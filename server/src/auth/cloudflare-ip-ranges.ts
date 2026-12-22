import { BlockList, isIP } from 'node:net';

/**
 * Rangos oficiales de Cloudflare: https://www.cloudflare.com/ips/
 * Revisar si Cloudflare los actualiza.
 */
export const CLOUDFLARE_IPV4_RANGES = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];

export const CLOUDFLARE_IPV6_RANGES = [
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

const cloudflareBlockList = (() => {
  const list = new BlockList();
  const add = (cidr: string, type: 'ipv4' | 'ipv6') => {
    const [network, prefix] = cidr.split('/');
    list.addSubnet(network, Number(prefix), type);
  };
  CLOUDFLARE_IPV4_RANGES.forEach((cidr) => add(cidr, 'ipv4'));
  CLOUDFLARE_IPV6_RANGES.forEach((cidr) => add(cidr, 'ipv6'));
  return list;
})();

/** true si la IP pertenece a la red de Cloudflare (el pedido llegó por su proxy). */
export const isCloudflareIp = (ip: string): boolean => {
  const version = isIP(ip);
  if (version === 0) return false;
  return cloudflareBlockList.check(ip, version === 4 ? 'ipv4' : 'ipv6');
};
