'use strict';
// Host-local operator detection shared by the transport and the room.
// A connection whose remote address is the server host's own address (loopback
// or any local network interface address, with IPv4-mapped IPv6 normalised) is
// an operator by default; every other remote address is a regular player
// until an operator explicitly grants them. Explicit grant/revoke decisions
// live on the profile (operatorExplicit) and are never undone by reconnect.
const os = require('os');

// Normalise an address for comparison: trim, lowercase, drop an IPv6 zone id,
// and unwrap IPv4-mapped IPv6 forms (::ffff:192.168.1.5 -> 192.168.1.5).
function normalizeAddress(raw) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return '';
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.startsWith('::ffff:')) {
    const v4 = s.slice(7);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) s = v4;
  }
  // Fully-expanded IPv4-mapped form (0:0:0:0:0:ffff:7f00:1) is rare but valid.
  const mapped = /^0*:0*:0*:0*:0*:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
  if (mapped) {
    const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16);
    s = [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.');
  }
  return s;
}

function isLoopbackAddress(address) {
  const a = normalizeAddress(address);
  if (!a) return false;
  if (a === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a);
}

// All addresses that identify this host: loopback plus every interface address.
function localHostAddresses() {
  const set = new Set(['127.0.0.1', '::1']);
  try {
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const ni of list || []) {
        const a = normalizeAddress(ni && ni.address);
        if (a) set.add(a);
      }
    }
  } catch (e) { /* interface enumeration must never break joins */ }
  return set;
}

// True when `remoteAddress` is the host itself (loopback or a local interface).
// Missing/empty/unknown addresses are NOT host-local: the production default
// must never grant operator status to a fixture that did not identify itself.
function isHostLocalAddress(remoteAddress, addresses) {
  const a = normalizeAddress(remoteAddress);
  if (!a) return false;
  if (isLoopbackAddress(a)) return true;
  const set = addresses || localHostAddresses();
  return set.has(a);
}

module.exports = { normalizeAddress, isLoopbackAddress, localHostAddresses, isHostLocalAddress };
