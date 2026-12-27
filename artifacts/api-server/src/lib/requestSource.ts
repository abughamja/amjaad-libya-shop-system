import net from "node:net";
import type { Request } from "express";

const plain = (ip: unknown) => String(ip ?? "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
const isLoopback = (ip: string) => ip === "::1" || /^127\./.test(ip);
const isThisPc = (host: string | undefined) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? "");

/** One home or phone gets a whole /64 of IPv6 addresses, so those count as one visitor. */
function visitorOf(ip: string): string {
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":")}::/64`;
}

/**
 * Where a request really comes from. The phone link (cloudflared) hands internet requests over from this
 * very PC, so the address 127.0.0.1 alone never means "the shop's PC": it also has to be addressed to this
 * PC and carry none of Cloudflare's marks. Those marks only count on such requests; on the shop's Wi-Fi
 * anyone could write them.
 */
export function requestSource(req: Request): { from: "pc" | "wifi" | "internet"; client: string } {
  const socketIp = plain(req.socket?.remoteAddress);
  if (!isLoopback(socketIp)) return { from: "wifi", client: visitorOf(socketIp) };
  const visitor = plain(req.headers["cf-connecting-ip"]);
  if (visitor || req.headers["cf-ray"] || req.headers["cdn-loop"] || !isThisPc(req.headers.host)) {
    return { from: "internet", client: net.isIP(visitor) ? visitorOf(visitor) : "unknown" };
  }
  return { from: "pc", client: "pc" };
}
