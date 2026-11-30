import { lookup } from "node:dns/promises"

import ipaddr from "ipaddr.js"

function isPrivateAddress(address: string) {
  try {
    let parsed = ipaddr.parse(address)

    if (parsed instanceof ipaddr.IPv6) {
      if (parsed.zoneId) return true
      if (parsed.isIPv4MappedAddress()) parsed = parsed.toIPv4Address()
    }

    // A public address is the only "unicast" range; everything else is local,
    // reserved, or otherwise unsuitable for server-side fetching.
    return parsed.range() !== "unicast"
  } catch {
    return true
  }
}

/**
 * Validates a URL and resolves its host before any server-side request.
 * Redirect destinations use this same check in the website extractor.
 */
export async function assertPublicHttpUrl(rawUrl: string) {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error("Enter a valid web address.")
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https links can be added.")
  }
  if (url.username || url.password) {
    throw new Error("Links with credentials aren’t supported.")
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Local or private links aren’t supported.")
  }

  if (ipaddr.isValid(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new Error("Local or private links aren’t supported.")
    }
    return url
  }

  const addresses = await lookup(hostname, { all: true, verbatim: true })
  if (
    addresses.length === 0 ||
    addresses.some(({ address }) => isPrivateAddress(address))
  ) {
    throw new Error("Local or private links aren’t supported.")
  }

  return url
}
