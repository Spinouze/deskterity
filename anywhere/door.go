package main

import (
	"context"
	"crypto/tls"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

const (
	// While the person signs in, then once everything works.
	lookSoon  = time.Second
	lookAgain = 5 * time.Second
	// The first certificate of an account takes about one minute.
	certificateWait = 2 * time.Minute
	greetingWait    = 10 * time.Second
	forgetWait      = 20 * time.Second
	// A page opens a few connections. More than this is not a person.
	maxVisits = 100
)

type settings struct {
	folder string
	target string
	name   string
	// Only for the tests, which have a network of their own.
	control string
}

func newServer(settings settings) *tsnet.Server {
	// Everything goes out through the relays of Tailscale, which cannot read it: see `parts.go`.
	return &tsnet.Server{
		Dir:        settings.folder,
		Hostname:   settings.name,
		ControlURL: settings.control,
		UserLogf:   func(string, ...any) {},
	}
}

// door is what the phone finds in the private network of the person.
type door struct {
	server *tsnet.Server
	client *local.Client
	target string
	// The person who signed in on this computer.
	owner  atomic.Int64
	visits chan struct{}
	// Null for a plain address: the private network already encrypts everything.
	secure *tls.Config
	origin string
}

func serve(ctx context.Context, settings settings, tell func(step)) error {
	server := newServer(settings)
	defer server.Close()
	client, err := server.LocalClient()
	if err != nil {
		return err
	}
	door := &door{
		server: server,
		client: client,
		target: settings.target,
		visits: make(chan struct{}, maxVisits),
	}
	var told step
	for {
		status, err := client.StatusWithoutPeers(ctx)
		if err != nil {
			return err
		}
		now, err := door.stepOf(ctx, status)
		if err != nil {
			return err
		}
		if now.State != "" && now != told {
			told = now
			tell(now)
		}
		wait := lookSoon
		if now.State == "ready" {
			wait = lookAgain
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
}

// stepOf tells where things are. The first time that all is well, it opens the door.
func (door *door) stepOf(ctx context.Context, status *ipnstate.Status) (step, error) {
	switch status.BackendState {
	case ipn.NeedsMachineAuth.String():
		return step{State: "approve"}, nil
	case ipn.NeedsLogin.String():
		// Asked again months later too: an account forgets its devices after a while.
		if status.AuthURL != "" {
			return step{State: "sign-in", URL: status.AuthURL}, nil
		}
	case ipn.Running.String():
		if status.Self == nil || len(status.TailscaleIPs) == 0 {
			return step{}, nil
		}
		door.owner.Store(int64(status.Self.UserID))
		if door.origin == "" {
			if err := door.open(ctx, status); err != nil {
				return step{}, err
			}
		}
		account := status.User[status.Self.UserID].LoginName
		return step{State: "ready", Origin: door.origin, Account: account}, nil
	}
	return step{}, nil
}

func (door *door) open(ctx context.Context, status *ipnstate.Status) error {
	port, origin := ":80", "http://"+status.TailscaleIPs[0].String()
	if name, ok := door.certify(ctx, status); ok {
		door.secure = &tls.Config{
			MinVersion:     tls.VersionTLS12,
			GetCertificate: door.client.GetCertificate,
		}
		port, origin = ":443", "https://"+name
	}
	listener, err := door.server.Listen("tcp", port)
	if err != nil {
		return err
	}
	door.origin = origin
	go func() {
		for {
			visitor, err := listener.Accept()
			if err != nil {
				return
			}
			select {
			case door.visits <- struct{}{}:
				go func() {
					defer func() { <-door.visits }()
					door.welcome(ctx, visitor)
				}()
			default:
				visitor.Close()
			}
		}
	}()
	return nil
}

// certify gets the certificate that some accounts allow: phones then show a padlock, and let the
// page use the microphone.
func (door *door) certify(ctx context.Context, status *ipnstate.Status) (string, bool) {
	if len(status.CertDomains) == 0 {
		return "", false
	}
	ctx, cancel := context.WithTimeout(ctx, certificateWait)
	defer cancel()
	name := status.CertDomains[0]
	_, _, err := door.client.CertPair(ctx, name)
	return name, err == nil
}

// welcome leads a device of the owner to Deskterity, which then asks for its own secret.
func (door *door) welcome(ctx context.Context, visitor net.Conn) {
	defer visitor.Close()
	if !door.isOwner(ctx, visitor.RemoteAddr().String()) {
		return
	}
	if door.secure != nil {
		greeting := tls.Server(visitor, door.secure)
		visitor.SetDeadline(time.Now().Add(greetingWait))
		if greeting.HandshakeContext(ctx) != nil {
			return
		}
		visitor.SetDeadline(time.Time{})
		visitor = greeting
	}
	deskterity, err := net.DialTimeout("tcp", door.target, greetingWait)
	if err != nil {
		return
	}
	defer deskterity.Close()
	// Stopping leaves nobody inside.
	defer context.AfterFunc(ctx, func() {
		visitor.Close()
		deskterity.Close()
	})()
	join(visitor, deskterity)
}

// isOwner is false for the other people of a shared account, for the devices that somebody lends,
// and for those that belong to nobody.
func (door *door) isOwner(ctx context.Context, address string) bool {
	ctx, cancel := context.WithTimeout(ctx, greetingWait)
	defer cancel()
	who, err := door.client.WhoIs(ctx, address)
	if err != nil || who.Node == nil || who.UserProfile == nil {
		return false
	}
	owner := tailcfg.UserID(door.owner.Load())
	return owner != 0 &&
		who.UserProfile.ID == owner &&
		who.Node.User == owner &&
		!who.Node.IsTagged() &&
		!(who.Node.Hostinfo.Valid() && who.Node.Hostinfo.ShareeNode())
}

type halfCloser interface{ CloseWrite() error }

// join carries what both say, until Deskterity has nothing more to say.
func join(visitor, deskterity net.Conn) {
	var asking sync.WaitGroup
	asking.Go(func() {
		io.Copy(deskterity, visitor)
		if one, ok := deskterity.(halfCloser); ok {
			one.CloseWrite()
		}
	})
	io.Copy(visitor, deskterity)
	visitor.Close()
	deskterity.Close()
	asking.Wait()
}

// forget takes this computer out of the account. Its identity is then worth nothing.
func forget(ctx context.Context, settings settings) error {
	server := newServer(settings)
	defer server.Close()
	client, err := server.LocalClient()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, forgetWait)
	defer cancel()
	for {
		status, err := client.StatusWithoutPeers(ctx)
		if err != nil {
			return err
		}
		switch status.BackendState {
		case ipn.NeedsLogin.String():
			return nil
		case ipn.Running.String(), ipn.NeedsMachineAuth.String():
			return client.Logout(ctx)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(lookSoon):
		}
	}
}
