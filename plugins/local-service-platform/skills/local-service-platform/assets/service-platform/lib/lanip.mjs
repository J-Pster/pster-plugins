// Picks the machine's LAN IPv4 for ${LAN_IP} (Expo Go on a phone, a device on the same Wi-Fi).
// Pure over the shape of os.networkInterfaces() so it can be tested; virtual adapters (WSL,
// Hyper-V, Docker, VPNs) are skipped because a phone cannot reach them.

const VIRTUAL = /(vEthernet|WSL|Hyper-V|docker|^br-|^veth|VirtualBox|VMware|vbox|tailscale|zerotier|utun|loopback|Npcap)/i;

function isPrivate(address) {
  if (address.startsWith('192.168.') || address.startsWith('10.')) return true;
  const m = /^172\.(\d+)\./.exec(address);
  return m !== null && Number(m[1]) >= 16 && Number(m[1]) <= 31;
}

/** First private, non-virtual, non-internal IPv4; else the first non-virtual one; else null. */
export function pickLanIp(interfaces) {
  const candidates = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    for (const e of entries ?? []) {
      const v4 = e.family === 'IPv4' || e.family === 4;
      if (v4 && !e.internal && !e.address.startsWith('169.254.')) candidates.push(e.address);
    }
  }
  return candidates.find(isPrivate) ?? candidates[0] ?? null;
}
