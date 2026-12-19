import {
  BaseError,
  createPublicClient,
  defineChain,
  fallback,
  formatEther,
  http,
} from "viem";

// Fast zero-429 primary RPC + official Monad Testnet RPC fallback with strict 4s timeout
export const PRIMARY_RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL || "https://monad-testnet.drpc.org";
export const BACKUP_RPC_URL = "https://testnet-rpc.monad.xyz";

export const MONAD_EXPLORER_URL = "https://testnet.monadscan.com";

export const DEFAULT_DEPLOYED_CONTRACT = "0xf51ca4995b5c066943a4f561b58d5d4913b1daa7";

export const ENV_CONTRACT_ADDRESS = (
  process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || DEFAULT_DEPLOYED_CONTRACT
).trim();

export const monadTestnet = defineChain({
  id: 10143,
  name: "Monad Testnet",
  nativeCurrency: {
    name: "Monad",
    symbol: "MON",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [PRIMARY_RPC_URL, BACKUP_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: "Monadscan",
      url: MONAD_EXPLORER_URL,
    },
  },
  testnet: true,
});

export const publicClient = createPublicClient({
  chain: monadTestnet,
  pollingInterval: 400,
  transport: fallback([
    http(PRIMARY_RPC_URL, {
      batch: { wait: 25 },
      timeout: 4500,
      retryCount: 2,
      retryDelay: 250,
    }),
    http(BACKUP_RPC_URL, {
      batch: { wait: 25 },
      timeout: 4500,
      retryCount: 2,
      retryDelay: 300,
    }),
  ]),
});

export interface EIP1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export async function ensureMonadTestnet(ethereum: EIP1193Provider): Promise<void> {
  const chainIdHex = "0x279f"; // 10143
  const currentChainHex = (await ethereum.request({
    method: "eth_chainId",
  })) as string;

  if (currentChainHex?.toLowerCase() === chainIdHex) {
    return;
  }

  try {
    await ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  } catch (switchErr: unknown) {
    const code = (switchErr as { code?: number })?.code;
    if (code === 4902) {
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainIdHex,
            chainName: "Monad Testnet",
            nativeCurrency: {
              name: "Monad",
              symbol: "MON",
              decimals: 18,
            },
            rpcUrls: [BACKUP_RPC_URL, PRIMARY_RPC_URL],
            blockExplorerUrls: [MONAD_EXPLORER_URL],
          },
        ],
      });
    } else {
      throw switchErr;
    }
  }
}

export function formatMon(wei: bigint, maxDecimals = 4): string {
  const raw = formatEther(wei);
  const [whole, frac] = raw.split(".");
  if (!frac) return whole;
  const trimmed = frac.slice(0, maxDecimals).replace(/0+$/, "");
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
}

export function shortAddr(addr?: string): string {
  if (!addr || addr.length < 10) return addr || "";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function extractRevertReason(err: unknown): string {
  if (err instanceof BaseError) {
    const walked = err.walk((e) => {
      const msg = (e as { reason?: string })?.reason;
      return Boolean(msg);
    }) as { reason?: string } | null;

    if (walked?.reason) {
      return walked.reason;
    }
    if (err.shortMessage) {
      const lines = err.shortMessage.split("\n");
      const reasonLine = lines.find(
        (l) =>
          l.includes("LoopPay") ||
          l.includes("ayni esnafta") ||
          l.includes("reverted") ||
          l.includes("reason:") ||
          l.includes("Yetersiz") ||
          l.includes("zaten olusturuldu") ||
          l.includes("Esnaf")
      );
      if (reasonLine) return reasonLine.trim();
      return err.shortMessage;
    }
  }
  if (err instanceof Error) {
    return err.message;
  }
  return "Bilinmeyen blokzincir hatasi";
}
