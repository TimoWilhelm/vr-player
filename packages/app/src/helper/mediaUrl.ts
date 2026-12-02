/** Public web URLs only; DNS and redirects are checked again in the Worker. */
export function isProxyAllowed(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      value.length <= 4096 &&
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port &&
      host.includes('.') &&
      !host.endsWith('.') &&
      !/^\[|^\d+\.\d+\.\d+\.\d+$/.test(host) &&
      !/(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid|onion)$/.test(
        host,
      ) &&
      host
        .split('.')
        .every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
    );
  } catch {
    return false;
  }
}
