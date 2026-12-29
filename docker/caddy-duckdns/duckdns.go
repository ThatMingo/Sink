// Package caddyduckdns lets Caddy prove a DuckDNS name for its certificate. It is Sink's own small bridge between Caddy
// (Apache 2.0) and the DuckDNS library of the libdns project (MIT), which does the work: the add-on others use has no
// license, so Sink can't hand it out (THIRD-PARTY.md).
//
// In a Caddyfile: `dns duckdns <token>`.
package caddyduckdns

import (
	"errors"

	"github.com/caddyserver/caddy/v2"
	"github.com/caddyserver/caddy/v2/caddyconfig/caddyfile"
	"github.com/caddyserver/certmagic"
	"github.com/libdns/duckdns"
)

func init() { caddy.RegisterModule(DuckDNS{}) }

// DuckDNS adds and removes the DNS entry that proves the name.
type DuckDNS struct {
	*duckdns.Provider
}

// CaddyModule is the name Caddy knows this by.
func (DuckDNS) CaddyModule() caddy.ModuleInfo {
	return caddy.ModuleInfo{
		ID:  "dns.providers.duckdns",
		New: func() caddy.Module { return &DuckDNS{Provider: &duckdns.Provider{}} },
	}
}

// UnmarshalCaddyfile reads the one thing DuckDNS needs, the account's token.
func (d *DuckDNS) UnmarshalCaddyfile(in *caddyfile.Dispenser) error {
	in.Next() // the word `duckdns`
	if !in.AllArgs(&d.APIToken) {
		return in.Err("duckdns needs exactly one value, the token")
	}
	return nil
}

// Provision fills in a token that is written as a placeholder, such as {env.SINK_HTTPS_TOKEN}.
func (d *DuckDNS) Provision(caddy.Context) error {
	d.APIToken = caddy.NewReplacer().ReplaceAll(d.APIToken, "")
	if d.APIToken == "" {
		return errors.New("duckdns: the token is empty")
	}
	return nil
}

var (
	_ caddy.Provisioner     = (*DuckDNS)(nil)
	_ caddyfile.Unmarshaler = (*DuckDNS)(nil)
	_ certmagic.DNSProvider = (*DuckDNS)(nil)
)
