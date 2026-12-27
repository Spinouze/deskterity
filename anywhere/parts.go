//go:build !(ts_omit_peerapiserver && ts_omit_serve && ts_omit_udptransport && ts_omit_portmapper && ts_omit_logtail && ts_omit_remoteconfig && ts_omit_ssh && ts_omit_taildrop)

package main

// With all its parts, the library of Tailscale opens this computer to the network of the house, can
// make it public on the internet, sends its journal, and obeys the settings of an administrator.
// This program is only ever made without them: this line stops any other way.
var _ = start_with_npm_run_anywhere
