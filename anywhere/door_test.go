package main

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
	"tailscale.com/net/netns"
	"tailscale.com/net/netstat"
	"tailscale.com/tsnet"
	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/logger"
)

// A whole private network that stays on this computer: no account and no internet.
func newNetwork(t *testing.T, isOnePerson bool) *testcontrol.Server {
	t.Helper()
	netns.SetEnabled(false)
	control := &testcontrol.Server{
		DERPMap:          integration.RunDERPAndSTUN(t, logger.Discard, "127.0.0.1"),
		MagicDNSDomain:   "tail-scale.ts.net",
		Logf:             logger.Discard,
		RequireAuth:      true,
		AllNodesSameUser: isOnePerson,
	}
	control.HTTPTestServer = httptest.NewUnstartedServer(control)
	control.HTTPTestServer.Start()
	t.Cleanup(control.HTTPTestServer.Close)
	return control
}

// What answers the phones in Deskterity. It counts who comes to it.
func newDeskterity(t *testing.T) (address string, visits *atomic.Int32) {
	t.Helper()
	visits = new(atomic.Int32)
	site := httptest.NewUnstartedServer(http.HandlerFunc(
		func(answer http.ResponseWriter, _ *http.Request) { io.WriteString(answer, "hello") }))
	site.Config.ConnState = func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			visits.Add(1)
		}
	}
	site.Start()
	t.Cleanup(site.Close)
	return site.Listener.Addr().String(), visits
}

type running struct {
	steps chan step
	stop  func()
}

func start(t *testing.T, settings settings) *running {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	steps, ended := make(chan step, 20), make(chan struct{})
	go func() {
		defer close(ended)
		if err := serve(ctx, settings, func(one step) { steps <- one }); err != nil && ctx.Err() == nil {
			steps <- step{State: "failed", Reason: err.Error()}
		}
	}()
	stop := func() {
		cancel()
		<-ended
	}
	t.Cleanup(stop)
	return &running{steps: steps, stop: stop}
}

func (running *running) next(t *testing.T, state string) step {
	t.Helper()
	select {
	case one := <-running.steps:
		if one.State != state {
			t.Fatalf("got %+v, wanted %q", one, state)
		}
		return one
	case <-time.After(30 * time.Second):
		t.Fatalf("no %q", state)
	}
	return step{}
}

// Another device that signed in to the same network.
func newPhone(t *testing.T, control *testcontrol.Server) *tsnet.Server {
	t.Helper()
	phone := newServer(settings{folder: t.TempDir(), name: "phone", control: control.BaseURL()})
	t.Cleanup(func() { phone.Close() })
	connect(t, control, phone)
	return phone
}

// Unlike `Up` of the library, it changes nothing to what the identity did before.
func connect(t *testing.T, control *testcontrol.Server, server *tsnet.Server) *local.Client {
	t.Helper()
	client, err := server.LocalClient()
	if err != nil {
		t.Fatal(err)
	}
	for range 300 {
		status, err := client.StatusWithoutPeers(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if status.BackendState == ipn.Running.String() {
			return client
		}
		if status.AuthURL != "" {
			control.CompleteAuth(status.AuthURL)
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("this device could not sign in")
	return nil
}

func ask(phone *tsnet.Server, origin string) (string, error) {
	client := http.Client{
		Timeout:   10 * time.Second,
		Transport: &http.Transport{DialContext: phone.Dial, DisableKeepAlives: true},
	}
	answer, err := client.Get(origin)
	if err != nil {
		return "", err
	}
	defer answer.Body.Close()
	text, err := io.ReadAll(answer.Body)
	return string(text), err
}

func TestAPhoneOfTheOwnerComesIn(t *testing.T) {
	t.Parallel()
	control := newNetwork(t, true)
	target, _ := newDeskterity(t)
	settings := settings{folder: t.TempDir(), target: target, name: "desk", control: control.BaseURL()}
	running := start(t, settings)
	control.CompleteAuth(running.next(t, "sign-in").URL)
	ready := running.next(t, "ready")
	if !strings.HasPrefix(ready.Origin, "http://100.") || ready.Account == "" {
		t.Fatalf("got %+v", ready)
	}
	phone := newPhone(t, control)
	if text, err := ask(phone, ready.Origin); err != nil || text != "hello" {
		t.Fatalf("got %q, %v", text, err)
	}
	// Nothing else of the computer answers, not even the door behind this one.
	_, port, _ := net.SplitHostPort(target)
	for _, other := range []string{port, "443", "8080"} {
		if text, err := ask(phone, ready.Origin+":"+other); err == nil {
			t.Fatalf("port %s answered %q", other, text)
		}
	}
	running.stop()
	if text, err := ask(phone, ready.Origin); err == nil {
		t.Fatalf("still open: %q", text)
	}
	// The next time, nobody signs in again.
	again := start(t, settings).next(t, "ready")
	if again != ready {
		t.Fatalf("got %+v, wanted %+v", again, ready)
	}
}

func TestSomebodyElseIsTurnedAway(t *testing.T) {
	t.Parallel()
	control := newNetwork(t, false)
	target, visits := newDeskterity(t)
	running := start(t, settings{folder: t.TempDir(), target: target, name: "desk", control: control.BaseURL()})
	control.CompleteAuth(running.next(t, "sign-in").URL)
	ready := running.next(t, "ready")
	stranger := newPhone(t, control)
	if text, err := ask(stranger, ready.Origin); err == nil {
		t.Fatalf("a stranger got %q", text)
	}
	if visits.Load() != 0 {
		t.Fatal("a stranger reached Deskterity")
	}
}

func TestADeviceOfNobodyIsTurnedAway(t *testing.T) {
	t.Parallel()
	control := newNetwork(t, true)
	target, visits := newDeskterity(t)
	running := start(t, settings{folder: t.TempDir(), target: target, name: "desk", control: control.BaseURL()})
	control.CompleteAuth(running.next(t, "sign-in").URL)
	ready := running.next(t, "ready")
	machine := newPhone(t, control)
	client, _ := machine.LocalClient()
	status, err := client.StatusWithoutPeers(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if text, err := ask(machine, ready.Origin); err != nil || text != "hello" {
		t.Fatalf("got %q, %v", text, err)
	}
	node := control.Node(status.Self.PublicKey).Clone()
	node.Tags = []string{"tag:server"}
	control.UpdateNode(node)
	before := visits.Load()
	for range 50 {
		if _, err = ask(machine, ready.Origin); err != nil {
			break
		}
		before = visits.Load()
		time.Sleep(100 * time.Millisecond)
	}
	if err == nil || visits.Load() != before {
		t.Fatalf("still welcome: %v", err)
	}
}

// A device of the same Wi-Fi finds nothing here, not even something that would refuse it.
func TestNothingListensOnTheNetworkOfTheHouse(t *testing.T) {
	t.Parallel()
	control := newNetwork(t, true)
	target, _ := newDeskterity(t)
	running := start(t, settings{folder: t.TempDir(), target: target, name: "desk", control: control.BaseURL()})
	control.CompleteAuth(running.next(t, "sign-in").URL)
	running.next(t, "ready")
	for range 20 {
		table, err := netstat.Get()
		if err != nil {
			t.Fatal(err)
		}
		for _, one := range table.Entries {
			if one.Pid == os.Getpid() && one.State == "LISTEN" && !one.Local.Addr().IsLoopback() {
				t.Fatalf("listens on %v", one.Local)
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func TestForgetting(t *testing.T) {
	t.Parallel()
	control := newNetwork(t, true)
	target, _ := newDeskterity(t)
	settings := settings{folder: t.TempDir(), target: target, name: "desk", control: control.BaseURL()}
	running := start(t, settings)
	control.CompleteAuth(running.next(t, "sign-in").URL)
	running.next(t, "ready")
	running.stop()
	if err := forget(t.Context(), settings); err != nil {
		t.Fatal(err)
	}
	// The identity is worth nothing any more.
	start(t, settings).next(t, "sign-in")
}
