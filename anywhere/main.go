// Lets the phone of the person reach Deskterity from anywhere, through their own Tailscale account.
//
// Deskterity starts this program, and it stops with Deskterity. It opens no port on the computer
// and nothing on the internet: only the devices of the account can knock, everything between them
// is encrypted, and this program turns away what does not belong to the owner of the account.
//
// It tells each step to Deskterity with one line of JSON on its standard output:
//
//	{"state":"sign-in","url":"…"}                    the person signs in on this page, once
//	{"state":"approve"}                              the account wants to approve this computer
//	{"state":"ready","origin":"…","account":"…"}     where the phone finds Deskterity
//	{"state":"failed","reason":"…"}                  and the program ends
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"net"
	"os"
	"os/signal"
)

type step struct {
	State   string `json:"state"`
	URL     string `json:"url,omitempty"`
	Origin  string `json:"origin,omitempty"`
	Account string `json:"account,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

func tell(one step) {
	line, _ := json.Marshal(one)
	os.Stdout.Write(append(line, '\n'))
}

func run(ctx context.Context) error {
	folder := flag.String("folder", "", "where the identity of this computer is kept")
	target := flag.String("target", "", "where Deskterity answers phones, such as 127.0.0.1:5317")
	name := flag.String("name", "deskterity", "the name of this computer in the account")
	isLeaving := flag.Bool("forget", false, "take this computer out of the account, then stop")
	flag.Parse()
	if *folder == "" {
		return errors.New("-folder is missing")
	}
	settings := settings{folder: *folder, target: *target, name: *name}
	if *isLeaving {
		return forget(ctx, settings)
	}
	// Nothing but Deskterity, on this computer, can ever be shown.
	if host, _, err := net.SplitHostPort(*target); err != nil || host != "127.0.0.1" {
		return errors.New("-target must be 127.0.0.1 and a port")
	}
	return serve(ctx, settings, tell)
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	// The input closes with Deskterity, even when it stops all of a sudden: nothing stays open.
	go func() {
		io.Copy(io.Discard, os.Stdin)
		stop()
	}()
	if err := run(ctx); err != nil && ctx.Err() == nil {
		tell(step{State: "failed", Reason: err.Error()})
		os.Exit(1)
	}
}
