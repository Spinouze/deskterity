import { createSocket } from 'node:dgram';
import os, { type NetworkInterfaceInfo } from 'node:os';

type Networks = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** Made by programs for themselves: no phone is there. */
const VIRTUAL = /vethernet|vmware|virtualbox|docker|wsl|hyper-v/i;

const toNumber = (address: string): number =>
  address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
const isWithin = (address: string, network: string, mask: string): boolean => {
  const bits = toNumber(mask);
  // Bitwise operations are signed: both sides are, in the same way.
  return (toNumber(address) & bits) === (toNumber(network) & bits);
};
const isPrivate = (address: string): boolean =>
  isWithin(address, '10.0.0.0', '255.0.0.0') ||
  isWithin(address, '172.16.0.0', '255.240.0.0') ||
  isWithin(address, '192.168.0.0', '255.255.0.0');

const own = (networks: Networks): (NetworkInterfaceInfo & { name: string })[] =>
  Object.entries(networks).flatMap(([name, all = []]) =>
    all
      .filter(({ family, internal }) => family === 'IPv4' && !internal)
      .map((one) => ({ ...one, name })),
  );

/** The address that this computer uses to go out. Nothing is sent. */
function outgoing(): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    const end = (address: string | null): void => {
      socket.close();
      resolve(address);
    };
    socket.once('error', () => end(null));
    // An address of the documentation, where nobody is.
    socket.connect(9, '192.0.2.1', () => end(socket.address().address));
  });
}

/** Where a phone of the same Wi-Fi finds this computer. Null without a network. */
export async function findHome(
  networks: Networks = os.networkInterfaces(),
  usual: () => Promise<string | null> = outgoing,
): Promise<string | null> {
  const near = own(networks).filter(
    ({ name, address }) => isPrivate(address) && !VIRTUAL.test(name),
  );
  const first = await usual();
  return (near.find(({ address }) => address === first) ?? near[0])?.address ?? null;
}

const plain = (address: string): string => address.replace(/^::ffff:/, '');

/** Only the devices of the same network may knock, whatever the box of the house lets in. */
export function isNear(
  address: string | undefined,
  networks: Networks = os.networkInterfaces(),
): boolean {
  const from = plain(address ?? '');
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(from)) return false;
  return own(networks).some(
    (one) => isPrivate(one.address) && isWithin(from, one.address, one.netmask),
  );
}

/** The private access brings its visitors from this computer itself. */
export const isLocal = (address: string | undefined): boolean =>
  plain(address ?? '') === '127.0.0.1';

export const isOwnAddress = (
  address: string,
  networks: Networks = os.networkInterfaces(),
): boolean => own(networks).some((one) => one.address === address);
