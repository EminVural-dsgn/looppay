"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createWalletClient,
  createPublicClient,
  http,
  custom,
  isAddress,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  Bot,
  CheckCircle2,
  Coffee,
  Copy,
  CreditCard,
  ExternalLink,
  Film,
  Gift,
  Lock,
  PlusCircle,
  Receipt,
  RefreshCw,
  Repeat,
  Send,
  ShieldAlert,
  ShieldCheck,
  Store,
  TrendingUp,
  Utensils,
  Wallet,
  Wifi,
} from "lucide-react";
import { LOOP_PAY_ABI, LOOP_PAY_BYTECODE } from "@/lib/loopPayArtifact";
import {
  ensureMonadTestnet,
  PRIMARY_RPC_URL,
  BACKUP_RPC_URL,
  ENV_CONTRACT_ADDRESS,
  extractRevertReason,
  formatMon,
  MONAD_EXPLORER_URL,
  monadTestnet,
  publicClient,
  shortAddr,
} from "@/lib/monadChain";

interface OnChainMerchant {
  id: bigint;
  name: string;
  category: string;
  menuItem: string;
  wallet: Address;
  itemPrice: bigint;
  poolContributionBps: bigint;
  totalSalesCount: bigint;
  directRevenueEarned: bigint;
  loopTrafficCount: bigint;
  bonusRevenueEarned: bigint;
  active: boolean;
}

interface CustomerLoopData {
  creditBalance: bigint;
  lastCreditMerchantId: bigint;
  currentLoopCount: bigint;
  currentLoopMerchants: readonly [bigint, bigint, bigint];
  userRewardReserve: bigint;
  completedLoops: bigint;
  totalDiscountSaved: bigint;
  totalCashbackEarned: bigint;
  totalCheckouts: bigint;
}

interface OnChainActivity {
  id: bigint;
  customer: Address;
  merchantId: bigint;
  cashPaid: bigint;
  creditUsed: bigint;
  creditMinted: bigint;
  loopStepAfter: bigint;
  jackpotPaid: bigint;
  timestamp: bigint;
}

interface DigitalReceipt {
  merchantName: string;
  category: string;
  menuItem: string;
  paidMon: string;
  savedMon: string;
  mintedCreditMon: string;
  completedFullLoop: boolean;
  latencyMs: number;
  txHash: Hex;
}

interface TxFeedback {
  type: "success" | "error" | "info";
  title: string;
  detail: string;
  txHash?: Hex;
  latencyMs?: number;
}

interface AiChatMessage {
  id: string;
  role: "user" | "ai";
  title?: string;
  text: string;
  actionMerchantId?: string;
  actionTab?: ActiveTab;
  actionLabel?: string;
}

type ActiveTab = "pos" | "network" | "analytics";

async function readLoopSnapshot(activeContract: Address, activeAccount: Address | null) {
  const failures: string[] = [];
  const base = {address: activeContract, abi: LOOP_PAY_ABI} as const;
  const endpoints = [...new Set([PRIMARY_RPC_URL, BACKUP_RPC_URL])];
  for (const mode of ["aggregate", "direct"]) {
    for (const url of endpoints) {
      try {
        const rpc = createPublicClient({
          chain: monadTestnet,
          transport: http(url, { batch: mode === "direct" ? {wait: 12} : false, retryCount: 0, timeout: 3000 }),
        });
        if (await rpc.getChainId() !== monadTestnet.id) throw new Error("Yanlış ağ.");
        if (mode === "aggregate") {
          const [merchantList, recentActs, resCredit, resJackpot, totVol, totCross, totLoops, customerState] =
            await rpc.multicall({
              multicallAddress: "0xcA11bde05977b3631167028862bE2a173976CA11",
              allowFailure: false,
              contracts: [
                {...base, functionName: "getAllMerchants"},
                {...base, functionName: "getRecentActivities", args: [BigInt(10)]},
                {...base, functionName: "reservedCreditPool"},
                {...base, functionName: "reservedJackpotPool"},
                {...base, functionName: "totalVolumeSettled"},
                {...base, functionName: "totalCrossMerchantVisits"},
                {...base, functionName: "totalFullLoopsCompleted"},
                {...base, functionName: "getCustomerState", args: [activeAccount ?? "0x0000000000000000000000000000000000000000"]},
              ],
            });
          return {cTuple: activeAccount ? customerState : null, merchantList, recentActs, resCredit, resJackpot, totVol, totCross, totLoops};
        }
        const code = await rpc.getBytecode({address: activeContract});
        if (!code || code === "0x") throw new Error("Bu adreste Monad Testnet sözleşme kodu bulunamadı.");
        const [
          cTuple, merchantList,
          recentActs,
          resCredit,
          resJackpot,
          totVol,
          totCross,
          totLoops,
        ] = await Promise.all([
          activeAccount ? rpc.readContract({
            address: activeContract, abi: LOOP_PAY_ABI,
            functionName: "getCustomerState", args: [activeAccount],
          }) : null,
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "getAllMerchants",
          }),
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "getRecentActivities",
            args: [BigInt(10)],
          }),
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "reservedCreditPool",
          }),
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "reservedJackpotPool",
          }),
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "totalVolumeSettled",
          }),
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "totalCrossMerchantVisits",
          }),
          rpc.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "totalFullLoopsCompleted",
          }),
        ]);
  
        return { cTuple, merchantList, recentActs, resCredit, resJackpot, totVol, totCross, totLoops };
      } catch (error) {
        if (mode === "aggregate") continue;
        const message = extractRevertReason(error);
        const reason = /no data|zero data|decode/i.test(message)
          ? "LoopPay verisi yok. Sözleşme adresini ve sürümünü kontrol edin."
          : /sözleşme kodu|Yanlış ağ/i.test(message) ? message
          : /429|rate limit/i.test(String(error)) ? "İstek kotası doldu." : "RPC yanıt vermedi.";
        failures.push((url === PRIMARY_RPC_URL ? "RPC 1 — " : "RPC 2 — ") + reason);
      }
    }
  }
  throw new Error([...new Set(failures)].join(" / "));
}

const STORAGE_CONTRACT_KEY = "looppay_contract_address_v3";

const EMPTY_CUSTOMER: CustomerLoopData = {
  creditBalance: BigInt(0),
  lastCreditMerchantId: BigInt(0),
  currentLoopCount: BigInt(0),
  currentLoopMerchants: [BigInt(0), BigInt(0), BigInt(0)],
  userRewardReserve: BigInt(0),
  completedLoops: BigInt(0),
  totalDiscountSaved: BigInt(0),
  totalCashbackEarned: BigInt(0),
  totalCheckouts: BigInt(0),
};

function JackpotConfetti({ burstId }: { burstId: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (burstId === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const palette = ["#ffffff", "#34d399", "#fbbf24", "#e4e4e7", "#a7f3d0"];
    const pieces = Array.from({ length: 140 }, (_, idx) => {
      const fromLeft = idx % 2 === 0;
      return {
        x: fromLeft ? canvas.width * 0.18 : canvas.width * 0.82,
        y: canvas.height * 0.25,
        vx: (fromLeft ? 1 : -1) * (3 + Math.random() * 9) + (Math.random() - 0.5) * 4,
        vy: -(8 + Math.random() * 11),
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.22,
        color: palette[idx % palette.length],
        opacity: 1,
      };
    });

    let frameId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let alive = false;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.28;
        p.vx *= 0.99;
        p.rot += p.vRot;
        if (elapsed > 3000) {
          p.opacity = Math.max(0, 1 - (elapsed - 3000) / 1500);
        }
        if (p.y < canvas.height + 40 && p.opacity > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = p.opacity;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        }
      }

      if (alive && elapsed < 4600) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [burstId]);

  if (burstId === 0) return null;
  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-50 h-full w-full"
    />
  );
}

export default function LoopPayPage() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("pos");
  const [confettiBurstId, setConfettiBurstId] = useState<number>(0);

  // Wallet & chain state
  const [account, setAccount] = useState<Address | null>(null);
  const [walletBalance, setWalletBalance] = useState<bigint>(BigInt(0));
  const [chainId, setChainId] = useState<number | null>(null);

  // Contract address state
  const [contractAddress, setContractAddress] = useState<Address | null>(
    isAddress(ENV_CONTRACT_ADDRESS) ? (ENV_CONTRACT_ADDRESS as Address) : null
  );
  const [manualAddressInput, setManualAddressInput] = useState<string>(ENV_CONTRACT_ADDRESS);
  const [isDeploying, setIsDeploying] = useState<boolean>(false);

  // Live On-Chain State
  const [merchants, setMerchants] = useState<OnChainMerchant[]>([]);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>("1");
  const [customer, setCustomer] = useState<CustomerLoopData>(EMPTY_CUSTOMER);
  const [activities, setActivities] = useState<OnChainActivity[]>([]);
  const [protocolStats, setProtocolStats] = useState<{
    reservedCreditPool: bigint;
    reservedJackpotPool: bigint;
    totalVolumeSettled: bigint;
    totalCrossMerchantVisits: bigint;
    totalFullLoopsCompleted: bigint;
  }>({
    reservedCreditPool: BigInt(0),
    reservedJackpotPool: BigInt(0),
    totalVolumeSettled: BigInt(0),
    totalCrossMerchantVisits: BigInt(0),
    totalFullLoopsCompleted: BigInt(0),
  });
  const readSequence = useRef(0);
  const [readError, setReadError] = useState("");
  const [validatedAddress, setValidatedAddress] = useState<Address | null>(null);
  const [isLoadingChain, setIsLoadingChain] = useState<boolean>(false);

  const [bootstrapPriceMon, setBootstrapPriceMon] = useState<string>("0.2");
  const [lastReceipt, setLastReceipt] = useState<DigitalReceipt | null>(null);
  const [sameShopRevertProof, setSameShopRevertProof] = useState<{
    merchantId: string;
    reason: string;
  } | null>(null);

  // LoopAI Chat state
  const [aiInput, setAiInput] = useState<string>("");
  const [aiThinking, setAiThinking] = useState<boolean>(false);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);

  // Gift credit & register merchant forms
  const [friendAddress, setFriendAddress] = useState<string>(
    "0x45C010c6CeCA359397c543FA60fe3d7596Ad3e07"
  );
  const [newMName, setNewMName] = useState<string>("Kayseri Kitap & Plak Kafe");
  const [newMCat, setNewMCat] = useState<string>("Kitapçı");
  const [newMItem, setNewMItem] = useState<string>("Seçili Kitap & Kahve Paketi");
  const [newMPrice, setNewMPrice] = useState<string>("0.2");
  const [newMContribPct, setNewMContribPct] = useState<string>("25");

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [txStage, setTxStage] = useState<"idle" | "wallet" | "chain">("idle");
  const [feedback, setFeedback] = useState<TxFeedback | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_CONTRACT_KEY);
      if (saved && isAddress(saved)) {
        setContractAddress(saved as Address);
        setManualAddressInput(saved);
        return;
      }
    } catch {
      // ignore
    }
    if (isAddress(ENV_CONTRACT_ADDRESS)) {
      setContractAddress(ENV_CONTRACT_ADDRESS as Address);
      setManualAddressInput(ENV_CONTRACT_ADDRESS);
    }
  }, []);

  const refreshWalletInfo = useCallback(async (addr: Address | null) => {
    if (!addr) {
      setWalletBalance(BigInt(0));
      return;
    }
    try {
      const bal = await publicClient.getBalance({ address: addr });
      setWalletBalance(bal);
    } catch {
      // ignore
    }
  }, []);

  const fetchChainState = useCallback(
    async (targetContract?: Address | null, targetAccount?: Address | null) => {
      const activeContract = targetContract ?? contractAddress;
      const activeAccount = targetAccount !== undefined ? targetAccount : account;

      if (!activeContract || !isAddress(activeContract)) return;

      const sequence = ++readSequence.current;
      setIsLoadingChain(true);
      try {
        const snapshot = await readLoopSnapshot(activeContract, activeAccount);
        if (sequence !== readSequence.current) return;
        const { cTuple, merchantList, recentActs, resCredit, resJackpot, totVol, totCross, totLoops } = snapshot;
        setReadError("");
        setValidatedAddress(activeContract);
        setFeedback(previous => previous?.title === "Ağ okuma hatası" ? null : previous);

        const parsedMerchants = [...merchantList] as OnChainMerchant[];
        setMerchants(parsedMerchants);
        setActivities([...recentActs] as OnChainActivity[]);
        setProtocolStats({
          reservedCreditPool: resCredit,
          reservedJackpotPool: resJackpot,
          totalVolumeSettled: totVol,
          totalCrossMerchantVisits: totCross,
          totalFullLoopsCompleted: totLoops,
        });

        if (
          parsedMerchants.length > 0 &&
          parsedMerchants[0]
        ) {
          setSelectedMerchantId(prev => parsedMerchants.some(m => m.id.toString() === prev) ? prev : parsedMerchants[0].id.toString());
        }

        if (activeAccount && cTuple) {
          setCustomer({
            creditBalance: cTuple[0],
            lastCreditMerchantId: cTuple[1],
            currentLoopCount: cTuple[2],
            currentLoopMerchants: cTuple[3],
            userRewardReserve: cTuple[4],
            completedLoops: cTuple[5],
            totalDiscountSaved: cTuple[6],
            totalCashbackEarned: cTuple[7],
            totalCheckouts: cTuple[8],
          });
          await refreshWalletInfo(activeAccount);
        } else {
          setCustomer(EMPTY_CUSTOMER);
        }
      } catch (err) {
        if (sequence !== readSequence.current) return;
        setReadError(extractRevertReason(err));
        setValidatedAddress(null);
      } finally {
        if (sequence === readSequence.current) setIsLoadingChain(false);
      }
    },
    [account, contractAddress, refreshWalletInfo]
  );

  useEffect(() => {
    const eth = typeof window !== "undefined" ? window.ethereum : undefined;
    if (!eth) return;

    const syncInitial = async () => {
      try {
        const [accounts, rawChain] = await Promise.all([
          eth.request({ method: "eth_accounts" }) as Promise<string[]>,
          eth.request({ method: "eth_chainId" }) as Promise<string>,
        ]);
        if (rawChain) setChainId(parseInt(rawChain, 16));
        if (accounts && accounts.length > 0 && isAddress(accounts[0])) {
          const addr = accounts[0] as Address;
          setAccount(addr);
          await refreshWalletInfo(addr);
        }
      } catch {
        // silent
      }
    };

    syncInitial();

    const handleAccountsChanged = (accs: unknown) => {
      const list = accs as string[];
      if (list && list.length > 0 && isAddress(list[0])) {
        const nextAddr = list[0] as Address;
        setAccount(nextAddr);
        refreshWalletInfo(nextAddr);
        fetchChainState(undefined, nextAddr);
      } else {
        setAccount(null);
        setWalletBalance(BigInt(0));
        setCustomer(EMPTY_CUSTOMER);
      }
    };

    const handleChainChanged = (hexId: unknown) => {
      if (typeof hexId === "string") {
        setChainId(parseInt(hexId, 16));
      }
      fetchChainState();
    };

    eth.on?.("accountsChanged", handleAccountsChanged);
    eth.on?.("chainChanged", handleChainChanged);
    return () => {
      eth.removeListener?.("accountsChanged", handleAccountsChanged);
      eth.removeListener?.("chainChanged", handleChainChanged);
    };
  }, [fetchChainState, refreshWalletInfo]);

  useEffect(() => {
    if (contractAddress) {
      fetchChainState(contractAddress, account);
    }
  }, [contractAddress, account, fetchChainState]);

  const connectWallet = async (): Promise<Address | null> => {
    if (!window.ethereum) {
      setFeedback({
        type: "error",
        title: "MetaMask bulunamadı",
        detail: "Tarayıcınızda MetaMask eklentisinin açık olduğundan emin olun.",
      });
      return null;
    }
    try {
      setBusyAction("connect");
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as string[];
      await ensureMonadTestnet(window.ethereum);
      const rawChain = (await window.ethereum.request({
        method: "eth_chainId",
      })) as string;
      setChainId(parseInt(rawChain, 16));

      if (accounts && accounts.length > 0 && isAddress(accounts[0])) {
        const addr = accounts[0] as Address;
        setAccount(addr);
        await refreshWalletInfo(addr);
        await fetchChainState(contractAddress, addr);
        return addr;
      }
      return null;
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Cüzdan bağlanamadı",
        detail: extractRevertReason(err),
      });
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const getReadyWalletClient = async (): Promise<{
    client: ReturnType<typeof createWalletClient>;
    signer: Address;
  }> => {
    if (!window.ethereum) {
      throw new Error("MetaMask eklentisi bulunamadı.");
    }
    const accounts = (await window.ethereum.request({
      method: "eth_requestAccounts",
    })) as string[];
    if (!accounts || accounts.length === 0 || !isAddress(accounts[0])) {
      throw new Error("MetaMask hesabı seçilemedi.");
    }
    const signer = accounts[0] as Address;
    await ensureMonadTestnet(window.ethereum);
    setAccount(signer);
    setChainId(monadTestnet.id);

    const client = createWalletClient({
      account: signer,
      chain: monadTestnet,
      transport: custom(window.ethereum),
    });
    return { client, signer };
  };

  const handleDeployContract = async () => {
    try {
      setIsDeploying(true);
      setBusyAction("deploy");
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();

      const hash = await client.deployContract({
        abi: LOOP_PAY_ABI,
        bytecode: LOOP_PAY_BYTECODE,
        account: signer,
        chain: monadTestnet,
        gas: BigInt(3500000),
      });

      setTxStage("chain");
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        pollingInterval: 400,
      });

      if (!receipt.contractAddress) {
        throw new Error("Kontrat adresi alınamadı.");
      }

      const deployedAddr = receipt.contractAddress;
      window.localStorage.setItem(STORAGE_CONTRACT_KEY, deployedAddr);
      setContractAddress(deployedAddr);
      setManualAddressInput(deployedAddr);
      setLastReceipt(null);
      setSameShopRevertProof(null);
      setAiMessages([]);
      setLastLatencyMs(null);

      // Automatically bootstrap the 3 merchants so the new contract is immediately ready
      setTxStage("wallet");
      const baseWei = parseEther(bootstrapPriceMon.trim() || "0.2");
      const merchantTreasury: Address =
        isAddress(friendAddress) && friendAddress.toLowerCase() !== signer.toLowerCase()
          ? (friendAddress as Address)
          : ("0x000000000000000000000000000000000000C0FE" as Address);

      const bootHash = await client.writeContract({
        address: deployedAddr,
        abi: LOOP_PAY_ABI,
        functionName: "bootstrapKayseriTrio",
        args: [merchantTreasury, merchantTreasury, merchantTreasury, baseWei],
        account: signer,
        chain: monadTestnet,
        gas: BigInt(1200000),
      });

      setTxStage("chain");
      await publicClient.waitForTransactionReceipt({
        hash: bootHash,
        pollingInterval: 400,
      });

      setSelectedMerchantId("1");
      setFeedback(null);
      await fetchChainState(deployedAddr, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Kontrat yüklenemedi",
        detail: extractRevertReason(err),
      });
    } finally {
      setIsDeploying(false);
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  useEffect(() => {
    if (validatedAddress && validatedAddress === contractAddress) {
      try { window.localStorage.setItem(STORAGE_CONTRACT_KEY, validatedAddress); } catch {}
    }
  }, [validatedAddress, contractAddress]);

  const handleAttachExistingContract = async () => {
    const trimmed = manualAddressInput.trim();
    if (!isAddress(trimmed)) {
      setFeedback({
        type: "error",
        title: "Geçersiz kontrat adresi",
        detail: "0x ile başlayan 42 karakterlik adres girin.",
      });
      return;
    }
    const addr = trimmed as Address;
    setReadError("");
    setValidatedAddress(null);
    setContractAddress(addr);
    await fetchChainState(addr, account);
  };

  const handleBootstrapTrio = async () => {
    if (!contractAddress) return;
    try {
      setBusyAction("bootstrap");
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();
      const baseWei = parseEther(bootstrapPriceMon.trim() || "0.2");
      const merchantTreasury: Address =
        isAddress(friendAddress) && friendAddress.toLowerCase() !== signer.toLowerCase()
          ? (friendAddress as Address)
          : ("0x000000000000000000000000000000000000C0FE" as Address);

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "bootstrapKayseriTrio",
        args: [merchantTreasury, merchantTreasury, merchantTreasury, baseWei],
        account: signer,
        chain: monadTestnet,
        gas: BigInt(1200000),
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setSelectedMerchantId("1");
      setFeedback({
        type: "success",
        title: "3'lü Esnaf Ağı Başlatıldı",
        detail: "Kahve Evi, Sinema ve Restoran aktif.",
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Başlatma başarısız",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  const handleTestSameShopRule = async (m: OnChainMerchant) => {
    if (!contractAddress) return;
    const activeAddr = account ?? (await connectWallet());
    if (!activeAddr) return;

    try {
      setBusyAction(`rule-${m.id.toString()}`);
      await publicClient.simulateContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "payAtMerchant",
        args: [m.id, true],
        value: m.itemPrice,
        account: activeAddr,
      });
    } catch (err) {
      const reason = extractRevertReason(err);
      setSameShopRevertProof({
        merchantId: m.id.toString(),
        reason,
      });
      setFeedback({
        type: "error",
        title: "Kontrat aynı dükkânda kredi kullanımını engelledi",
        detail: reason,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePosCheckout = async (m: OnChainMerchant, wantCredit: boolean) => {
    if (!contractAddress) return;
    try {
      setBusyAction(`pay-${m.id.toString()}`);
      setTxStage("wallet");
      const prevCompletedLoops = customer.completedLoops;
      const { client, signer } = await getReadyWalletClient();

      // Empty eth_call results are valid JSON-RPC responses and do not trigger transport fallback.
      const verifyCheckout = async (url: string) => {
        const rpc = createPublicClient({
          chain: monadTestnet,
          transport: http(url, { batch: false, timeout: 3500, retryCount: 0 }),
        });
        const [chain, code] = await Promise.all([
          rpc.getChainId(), rpc.getBytecode({ address: contractAddress }),
        ]);
        if (chain !== monadTestnet.id) throw new Error("Yanlış RPC ağı.");
        if (!code || code === "0x") throw new Error("Bu adreste sözleşme kodu bulunamadı.");
        const quoteCall = {
          address: contractAddress, abi: LOOP_PAY_ABI, functionName: "getQuote",
          args: [signer, m.id, wantCredit],
        } as const;
        // getQuote takes the customer explicitly and does not depend on msg.sender.
        const [cash, discount, minted, eligible] = await rpc.readContract({
          ...quoteCall, account: signer,
        }).catch(async (error: unknown) => {
          if (!/no data|zero data/i.test(extractRevertReason(error))) throw error;
          const [quote] = await rpc.multicall({
            multicallAddress: "0xcA11bde05977b3631167028862bE2a173976CA11",
            allowFailure: false, contracts: [quoteCall],
          });
          return quote;
        });
        const redeem = wantCredit && eligible;
        if (cash <= BigInt(0) || cash + discount !== m.itemPrice ||
            (!redeem && discount !== BigInt(0)) ||
            selectedMerchantId !== m.id.toString() || !posCalc ||
            cash !== posCalc.netPayableWei || minted !== posCalc.nextCreditWei) {
          throw new Error("POS ve sözleşme tutarları uyuşmuyor. Yenile düğmesine basın.");
        }
        const call = {
          address: contractAddress, abi: LOOP_PAY_ABI, functionName: "payAtMerchant",
          args: [m.id, redeem], value: cash, account: signer,
        } as const;
        await rpc.simulateContract(call);
        const gas = await rpc.estimateContractGas(call);
        return { cash, discount, minted, redeem, gas };
      };
      const verifyWithRetry = async () => {
        const reasons: string[] = [];
        for (const url of new Set([PRIMARY_RPC_URL, BACKUP_RPC_URL])) {
          try { return await verifyCheckout(url); }
          catch (error) { reasons.push(extractRevertReason(error)); }
        }
        throw new Error("Ödeme gönderilmedi. Monad Testnet sözleşme adresini ve sürümünü kontrol edin. " + [...new Set(reasons)].join(" / "));
      };
      const { cash: finalPayable, discount: finalDiscount, minted: creditToMint,
        redeem: finalUseCredit, gas } = await verifyWithRetry();
      const gasLimit = (gas * BigInt(125)) / BigInt(100);

      const visitedIds = customer.currentLoopMerchants
        .slice(0, Number(customer.currentLoopCount))
        .map((x) => x.toString());
      const willCompleteFullLoop =
        Number(customer.currentLoopCount) === 2 &&
        !visitedIds.includes(m.id.toString());

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "payAtMerchant",
        args: [m.id, finalUseCredit],
        value: finalPayable,
        account: signer,
        chain: monadTestnet,
        gas: gasLimit,
      });

      setTxStage("chain");
      setSameShopRevertProof(null);
      const t0 = performance.now();
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        pollingInterval: 400,
      });
      const elapsed = Math.round(performance.now() - t0);

      if (receipt.status === "reverted") {
        throw new Error("İşlem zincirde revert oldu.");
      }

      // Check updated completedLoops directly from chain to guarantee confetti trigger
      let jackpotTriggered = willCompleteFullLoop;
      try {
        const updatedCustomer = await publicClient.readContract({
          address: contractAddress,
          abi: LOOP_PAY_ABI,
          functionName: "getCustomerState",
          args: [signer],
        });
        if (updatedCustomer[5] > prevCompletedLoops) {
          jackpotTriggered = true;
        }
      } catch {
        // fallback to willCompleteFullLoop
      }

      setLastLatencyMs(elapsed);

      setLastReceipt({
        merchantName: m.name,
        category: m.category,
        menuItem: m.menuItem,
        paidMon: formatMon(finalPayable),
        savedMon: formatMon(finalDiscount),
        mintedCreditMon: formatMon(creditToMint),
        completedFullLoop: jackpotTriggered,
        latencyMs: elapsed,
        txHash: hash,
      });

      if (jackpotTriggered) {
        setConfettiBurstId((prev) => prev + 1);
        setFeedback({
          type: "success",
          title: `3/3 Tam Tur Jackpot Tamamlandı!`,
          detail: `${m.name} ödemesi onaylandı. Jackpot ödülü cüzdanınıza ve 3 esnafa otomatik dağıtıldı.`,
          txHash: hash,
          latencyMs: elapsed,
        });
      } else {
        setFeedback({
          type: "success",
          title: `Ödeme Onaylandı • +${formatMon(creditToMint)} MON Kredi`,
          detail: `${m.name} kasasına ${formatMon(finalPayable)} MON ödendi.`,
          txHash: hash,
          latencyMs: elapsed,
        });
      }

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Ödeme tamamlanamadı",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  const handleGiftCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contractAddress) return;
    const target = friendAddress.trim();
    if (!isAddress(target)) {
      setFeedback({
        type: "error",
        title: "Geçersiz adres",
        detail: "0x ile başlayan geçerli bir Monad Testnet adresi girin.",
      });
      return;
    }
    if (customer.creditBalance <= BigInt(0)) return;

    try {
      setBusyAction("gift");
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();
      const amount = customer.creditBalance;

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "giftCredit",
        args: [target as Address, amount],
        account: signer,
        chain: monadTestnet,
        gas: BigInt(300000),
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setFeedback({
        type: "success",
        title: "Kredi Gönderildi",
        detail: `${formatMon(amount)} MON kredi ${shortAddr(target)} adresine aktarıldı.`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Kredi gönderilemedi",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  const handleRegisterMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contractAddress) return;
    try {
      setBusyAction("registerMerchant");
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();

      const priceWei = parseEther(newMPrice.trim() || "0.2");
      const contribBps = BigInt(Math.round(parseFloat(newMContribPct || "25") * 100));
      const merchantTreasury: Address =
        isAddress(friendAddress) && friendAddress.toLowerCase() !== signer.toLowerCase()
          ? (friendAddress as Address)
          : signer;

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "registerMerchant",
        args: [
          newMName.trim(),
          newMCat.trim(),
          newMItem.trim(),
          merchantTreasury,
          priceWei,
          contribBps,
        ],
        account: signer,
        chain: monadTestnet,
        gas: BigInt(650000),
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setFeedback({
        type: "success",
        title: `${newMName} Eklendi`,
        detail: `Yeni işletme ağa kaydedildi.`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
      setActiveTab("pos");
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Kayıt başarısız",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  const handleToggleHappyHour = async (m: OnChainMerchant) => {
    if (!contractAddress) return;
    const isCurrentlyBoosted = Number(m.poolContributionBps) >= 3500;
    const targetBps = isCurrentlyBoosted ? BigInt(2500) : BigInt(4000);

    try {
      setBusyAction(`hh-${m.id.toString()}`);
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "updateMerchantPoolRate",
        args: [m.id, targetBps],
        account: signer,
        chain: monadTestnet,
        gas: BigInt(300000),
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setFeedback({
        type: "success",
        title: isCurrentlyBoosted
          ? `${m.name} Normal Orana (%25) Döndü`
          : `${m.name} Happy-Hour (%40) Aktif`,
        detail: `Havuz katkı oranı güncellendi.`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
      if (!isCurrentlyBoosted) {
        setSelectedMerchantId(m.id.toString());
      }
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Oran güncellenemedi",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  const merchantMap = useMemo(() => {
    const map: Record<string, OnChainMerchant> = {};
    for (const m of merchants) {
      map[m.id.toString()] = m;
    }
    return map;
  }, [merchants]);

  const visitedSet = useMemo(() => {
    const s = new Set<string>();
    const count = Number(customer.currentLoopCount);
    for (let i = 0; i < count; i++) {
      s.add(customer.currentLoopMerchants[i].toString());
    }
    return s;
  }, [customer]);

  const selectedMerchant = useMemo(() => {
    if (merchants.length === 0) return null;
    return (
      merchants.find((m) => m.id.toString() === selectedMerchantId) || merchants[0]
    );
  }, [merchants, selectedMerchantId]);

  const creditOriginMerchant =
    customer.lastCreditMerchantId > BigInt(0)
      ? merchantMap[customer.lastCreditMerchantId.toString()]
      : undefined;

  // Smart Turkish Intent-Aware LoopAI (reads live on-chain state)
  const generateSmartAiReply = useCallback(
    (rawPrompt: string): AiChatMessage => {
      const q = rawPrompt
        .toLowerCase()
        .replace(/ı/g, "i")
        .replace(/İ/g, "i")
        .replace(/ğ/g, "g")
        .replace(/ü/g, "u")
        .replace(/ş/g, "s")
        .replace(/ö/g, "o")
        .replace(/ç/g, "c");

      const id = `${Date.now()}-${Math.random()}`;
      if (merchants.length === 0) {
        return {
          id,
          role: "ai",
          title: "Esnaf Ağı Hazır Değil",
          text: "Önce 3'lü esnaf ağını başlatın.",
        };
      }

      const creditYieldOf = (m: OnChainMerchant) =>
        (m.itemPrice * m.poolContributionBps * BigInt(7000)) / BigInt(100000000);

      if (q.includes("arkadas") || q.includes("pasla") || q.includes("hediye") || q.includes("gonder")) {
        return {
          id,
          role: "ai",
          title: "Kredi Transferi",
          text:
            customer.creditBalance > BigInt(0)
              ? `Cüzdanındaki ${formatMon(customer.creditBalance)} MON krediyi arkadaşına gönderebilirsin.`
              : "Gönderilebilir kredin yok. Önce bir işletmeden alışveriş yap.",
          actionTab: "network",
          actionLabel: "Kredi Gönder Ekranına Geç →",
        };
      }

      const afterSonra = q.includes("sonra") ? q.split("sonra").slice(1).join(" ") : q;
      const findMentionedMerchant = (text: string): OnChainMerchant | null => {
        let bestMatch: { merchant: OnChainMerchant; pos: number } | null = null;
        for (const m of merchants) {
          const keywords: string[] = [m.name.toLowerCase(), m.category.toLowerCase()];
          const catNorm = m.category
            .toLowerCase()
            .replace(/ı/g, "i")
            .replace(/ş/g, "s")
            .replace(/ç/g, "c")
            .replace(/ğ/g, "g")
            .replace(/ü/g, "u")
            .replace(/ö/g, "o");
          if (catNorm.includes("sinema")) keywords.push("sinema", "film", "imax", "bilet");
          if (catNorm.includes("restoran"))
            keywords.push("restoran", "yemek", "burger", "acikt", "aksam", "menu");
          if (catNorm.includes("kahve"))
            keywords.push("kahve", "latte", "filtre", "kruvasan", "kafe");
          if (catNorm.includes("kitap")) keywords.push("kitap", "plak");

          for (const kw of keywords) {
            const normKw = kw
              .replace(/ı/g, "i")
              .replace(/ş/g, "s")
              .replace(/ç/g, "c")
              .replace(/ğ/g, "g")
              .replace(/ü/g, "u")
              .replace(/ö/g, "o");
            const idx = text.lastIndexOf(normKw);
            if (idx !== -1 && (!bestMatch || idx > bestMatch.pos)) {
              bestMatch = { merchant: m, pos: idx };
            }
          }
        }
        return bestMatch ? bestMatch.merchant : null;
      };

      const targetMerchant =
        findMentionedMerchant(afterSonra) || findMentionedMerchant(q);

      if (targetMerchant) {
        const hasCredit = customer.creditBalance > BigInt(0);
        const isLockedHere =
          hasCredit && customer.lastCreditMerchantId === targetMerchant.id;
        const nextCredit = creditYieldOf(targetMerchant);
        const willCompleteLoop =
          Number(customer.currentLoopCount) === 2 &&
          !visitedSet.has(targetMerchant.id.toString());

        if (isLockedHere) {
          const alternative =
            merchants.find((m) => m.id !== targetMerchant.id) || merchants[0];
          return {
            id,
            role: "ai",
            title: `${targetMerchant.name} Kredi Kilidi`,
            text: `Kredin bu işletmeden kazanıldığı için aynı yerde kullanılamaz. İndirim için ${alternative.name} kasasına geçebilirsin.`,
            actionMerchantId: alternative.id.toString(),
            actionLabel: `${alternative.name} Kasasına Geç →`,
          };
        }

        const maxRedeem = targetMerchant.itemPrice / BigInt(2);
        const discount = hasCredit
          ? customer.creditBalance > maxRedeem
            ? maxRedeem
            : customer.creditBalance
          : BigInt(0);
        const netPay = targetMerchant.itemPrice - discount;

        return {
          id,
          role: "ai",
          title: `Önerilen Durak: ${targetMerchant.name}`,
          text: `${
            hasCredit
              ? `${formatMon(discount)} MON indirimle kasada ${formatMon(netPay)} MON ödersin`
              : `Kasada ${formatMon(targetMerchant.itemPrice)} MON ödeyerek döngüyü başlatırsın`
          } ve +${formatMon(nextCredit)} MON yeni kredi kazanırsın.${
            willCompleteLoop ? " Bu ödeme 3/3 Jackpot ödülünü de açar!" : ""
          }`,
          actionMerchantId: targetMerchant.id.toString(),
          actionLabel: `${targetMerchant.name} Kasasına Götür →`,
        };
      }

      const eligibleUnvisited = merchants
        .filter(
          (m) =>
            !visitedSet.has(m.id.toString()) &&
            (customer.creditBalance === BigInt(0) || customer.lastCreditMerchantId !== m.id)
        )
        .sort((a, b) => (creditYieldOf(b) > creditYieldOf(a) ? 1 : -1));

      const best =
        eligibleUnvisited[0] ||
        merchants.find((m) => customer.lastCreditMerchantId !== m.id) ||
        merchants[0];
      const bestCredit = creditYieldOf(best);
      const isFinalStop =
        Number(customer.currentLoopCount) === 2 && !visitedSet.has(best.id.toString());

      return {
        id,
        role: "ai",
        title: isFinalStop
          ? `Son Durak: ${best.name} (3/3 Jackpot)`
          : `Sıradaki Öneri: ${best.name}`,
        text:
          customer.creditBalance > BigInt(0)
            ? `${formatMon(customer.creditBalance)} MON kredini burada indirim olarak kullanıp +${formatMon(bestCredit)} MON yeni kredi kazanabilirsin.`
            : `${best.name} ile başlayıp +${formatMon(bestCredit)} MON kredi kazanabilirsin.`,
        actionMerchantId: best.id.toString(),
        actionLabel: `${best.name} Kasasına Götür →`,
      };
    },
    [customer, merchants, visitedSet]
  );

  const handleAskLoopAi = (promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;

    const userMsg: AiChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: clean,
    };
    setAiMessages((prev) => [...prev.slice(-3), userMsg]);
    setAiInput("");
    setAiThinking(true);

    setTimeout(() => {
      const reply = generateSmartAiReply(clean);
      setAiMessages((prev) => [...prev.slice(-4), reply]);
      setAiThinking(false);
    }, 220);
  };

  const defaultAiSuggestion = useMemo(
    () => generateSmartAiReply("en karli sonraki duragim neresi"),
    [generateSmartAiReply]
  );

  const getCategoryIcon = (cat: string, className = "h-5 w-5") => {
    const lower = cat.toLowerCase();
    if (lower.includes("kahve")) return <Coffee className={`${className} text-zinc-200`} />;
    if (lower.includes("sinema") || lower.includes("film"))
      return <Film className={`${className} text-zinc-200`} />;
    if (lower.includes("restoran") || lower.includes("yemek") || lower.includes("burger"))
      return <Utensils className={`${className} text-zinc-200`} />;
    return <Store className={`${className} text-zinc-200`} />;
  };

  const isWrongChain = chainId !== null && chainId !== monadTestnet.id;

  const posCalc = useMemo(() => {
    if (!selectedMerchant) return null;
    const hasCredit = customer.creditBalance > BigInt(0);
    const isSameOriginShop =
      hasCredit && customer.lastCreditMerchantId === selectedMerchant.id;
    const canRedeemHere = hasCredit && !isSameOriginShop;

    const maxRedeem = selectedMerchant.itemPrice / BigInt(2);
    const discountWei = canRedeemHere
      ? customer.creditBalance > maxRedeem
        ? maxRedeem
        : customer.creditBalance
      : BigInt(0);
    const netPayableWei = selectedMerchant.itemPrice - discountWei;

    const poolContrib =
      (selectedMerchant.itemPrice * selectedMerchant.poolContributionBps) /
      BigInt(10000);
    const merchantDirectWei = selectedMerchant.itemPrice - poolContrib;
    const nextCreditWei = (poolContrib * BigInt(7000)) / BigInt(10000);
    const jackpotAddWei = poolContrib - nextCreditWei;

    const visitedInLoop = visitedSet.has(selectedMerchant.id.toString());
    const triggersJackpot =
      Number(customer.currentLoopCount) === 2 && !visitedInLoop;

    return {
      hasCredit,
      isSameOriginShop,
      canRedeemHere,
      discountWei,
      netPayableWei,
      merchantDirectWei,
      nextCreditWei,
      jackpotAddWei,
      visitedInLoop,
      triggersJackpot,
    };
  }, [customer, selectedMerchant, visitedSet]);

  return (
    <div className="min-h-screen pb-16 text-zinc-100">
      <JackpotConfetti burstId={confettiBurstId} />

      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#09090b]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-black">
              <Repeat className="h-4 w-4" />
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-base font-bold tracking-tight text-white">
                LoopPay
              </span>
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] font-medium text-zinc-400">
                Monad • 10143 • R3
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {contractAddress && (
              <div className="flex items-center">
                <a
                  href={`${MONAD_EXPLORER_URL}/address/${contractAddress}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 rounded-l-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-300 transition hover:border-white/25 hover:text-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="font-mono">{shortAddr(contractAddress)}</span>
                  <ExternalLink className="h-3 w-3 opacity-50" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(contractAddress);
                    setFeedback({
                      type: "info",
                      title: "Kontrat adresi kopyalandı",
                      detail: contractAddress,
                    });
                  }}
                  title="Kopyala"
                  className="border border-l-0 border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-400 transition hover:bg-white/10 hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    ++readSequence.current;
                    setIsLoadingChain(false);
                    setReadError("");
                    setValidatedAddress(null);
                    setCustomer(EMPTY_CUSTOMER);
                    window.localStorage.removeItem(STORAGE_CONTRACT_KEY);
                    setContractAddress(null);
                    setMerchants([]);
                    setLastReceipt(null);
                  }}
                  className="rounded-r-xl border border-l-0 border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-medium text-zinc-400 transition hover:bg-white/10 hover:text-white"
                >
                  Değiştir
                </button>
              </div>
            )}

            {contractAddress && (
              <button
                onClick={() => fetchChainState()}
                disabled={isLoadingChain}
                className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingChain ? "animate-spin" : ""}`}
                />
                <span>Yenile</span>
              </button>
            )}

            {account ? (
              <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-3 py-1.5 text-xs text-white">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono font-medium">{shortAddr(account)}</span>
                <span className="rounded-lg bg-black/50 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                  {formatMon(walletBalance, 3)} MON
                </span>
              </div>
            ) : (
              <button
                onClick={() => connectWallet()}
                disabled={busyAction === "connect"}
                className="flex items-center gap-2 rounded-xl bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:opacity-60"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>{busyAction === "connect" ? "Bağlanıyor..." : "Cüzdan Bağla"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 pt-6">
        {/* Wrong Chain Alert */}
        {isWrongChain && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#141418] p-4 text-sm text-zinc-200">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>MetaMask farklı bir ağda. Monad Testnet (10143) ağına geçin.</span>
            </div>
            <button
              onClick={() => connectWallet()}
              className="rounded-xl bg-white px-4 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200"
            >
              Ağı Değiştir
            </button>
          </div>
        )}

        {/* Clean Minimal Feedback Banner */}
        {feedback && (
          <div
            className={`animate-receipt rounded-2xl border p-3.5 ${
              feedback.type === "success"
                ? "border-emerald-500/30 bg-emerald-950/30 text-zinc-100"
                : feedback.type === "error"
                ? "border-rose-500/35 bg-rose-950/35 text-rose-100"
                : "border-white/12 bg-[#141418] text-zinc-200"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {feedback.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                ) : feedback.type === "error" ? (
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-zinc-400" />
                )}
                <div>
                  <p className="text-xs font-semibold">{feedback.title}</p>
                  <p className="text-[11px] text-zinc-400">{feedback.detail}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {feedback.latencyMs !== undefined && (
                  <span className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1 font-mono text-[11px] text-zinc-300">
                    {feedback.latencyMs} ms
                  </span>
                )}
                {feedback.txHash && (
                  <a
                    href={`${MONAD_EXPLORER_URL}/tx/${feedback.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-zinc-200"
                  >
                    <span> İşlem</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <button
                  onClick={() => setFeedback(null)}
                  className="px-1.5 py-0.5 text-xs text-zinc-500 hover:text-white"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        )}

        {/* HERO: JACKPOT POOL & 3-STEP CIRCUIT */}
        <section className="obsidian-card rounded-3xl p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Award className="h-3.5 w-3.5 text-zinc-300" />
                <span>3/3 Jackpot Havuzu</span>
              </div>

              <div className="flex flex-wrap items-baseline gap-3">
                <span className="font-mono text-3xl font-bold tracking-tight text-white sm:text-4xl">
                  {formatMon(
                    customer.userRewardReserve > BigInt(0)
                      ? customer.userRewardReserve
                      : protocolStats.reservedJackpotPool
                  )}{" "}
                  <span className="text-lg font-medium text-zinc-400">MON</span>
                </span>

                <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-xs text-emerald-300">
                  Kredin: {formatMon(customer.creditBalance)} MON
                </span>

                {lastLatencyMs !== null && (
                  <span className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 font-mono text-xs text-zinc-400">
                    {lastLatencyMs} ms
                  </span>
                )}
              </div>

              <p className="text-xs text-zinc-400">
                3 farklı esnaftan alışveriş yap; havuzun %67&apos;si cüzdanına nakit, %33&apos;ü 3 esnafa bonus yatar.
              </p>
            </div>

            {/* 3-Step Visual Circuit */}
            <div className="relative flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#0b0b0e] px-4 py-3.5">
              <svg
                className="pointer-events-none absolute inset-x-8 top-1/2 h-2 -translate-y-1/2 overflow-visible"
                width="84%"
                height="8"
              >
                <line
                  x1="0%"
                  y1="4"
                  x2="100%"
                  y2="4"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1.5"
                />
                <line
                  x1="0%"
                  y1="4"
                  x2="100%"
                  y2="4"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="1.5"
                  className="animate-flow-beam"
                />
              </svg>

              {[
                { label: "1. Kahveci", icon: Coffee, idx: 0 },
                { label: "2. Sinema", icon: Film, idx: 1 },
                { label: "3. Restoran", icon: Utensils, idx: 2 },
              ].map((node) => {
                const done = Number(customer.currentLoopCount) > node.idx;
                const isNext = Number(customer.currentLoopCount) === node.idx;
                const IconComp = node.icon;
                const linkedM = merchants[node.idx];

                return (
                  <button
                    key={node.idx}
                    type="button"
                    onClick={() => {
                      if (linkedM) {
                        setSelectedMerchantId(linkedM.id.toString());
                        setActiveTab("pos");
                      }
                    }}
                    className={`relative z-10 flex min-w-[78px] flex-col items-center rounded-xl border px-2.5 py-2 text-center transition ${
                      done
                        ? "border-emerald-500/45 bg-[#0f1f18] text-emerald-200"
                        : isNext
                        ? "border-white bg-[#18181e] text-white"
                        : "border-white/[0.08] bg-[#101014] text-zinc-500"
                    }`}
                  >
                    <IconComp className="mb-1 h-4 w-4" />
                    <span className="text-[11px] font-semibold">{node.label}</span>
                    <span className="text-[9px] opacity-75">
                      {done ? "✓ Tamam" : `${node.idx + 1}/3`}
                    </span>
                  </button>
                );
              })}

              <div
                className={`relative z-10 flex min-w-[78px] flex-col items-center rounded-xl border px-2.5 py-2 text-center ${
                  Number(customer.currentLoopCount) === 2
                    ? "border-emerald-400/60 bg-[#0f1f18] text-emerald-200"
                    : "border-white/15 bg-[#15151a] text-zinc-200"
                }`}
              >
                <Award className="mb-1 h-4 w-4" />
                <span className="text-[11px] font-semibold">Jackpot</span>
                <span className="font-mono text-[9px] text-zinc-400">
                  {customer.completedLoops.toString()}x Tur
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Contract Setup Card (only if user clicks Değiştir) */}
        {!contractAddress && (
          <section className="obsidian-card rounded-3xl p-6">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <h2 className="text-base font-bold text-white">
                  LoopPay Kontrat Bağlantısı
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Yeni kontrat yükleyin veya mevcut kontrat adresini girin.
                </p>
              </div>
              <button
                onClick={handleDeployContract}
                disabled={isDeploying}
                className="rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:opacity-60"
              >
                {isDeploying ? "Yükleniyor..." : "Yeni Kontrat Deploy Et"}
              </button>
            </div>
            <div className="mt-4 flex flex-col gap-2 border-t border-white/10 pt-4 sm:flex-row">
              <input
                type="text"
                value={manualAddressInput}
                onChange={(e) => setManualAddressInput(e.target.value)}
                placeholder="0x..."
                className="flex-1 rounded-xl border border-white/10 bg-black/50 px-3.5 py-2 font-mono text-xs text-white focus:border-white/40 focus:outline-none"
              />
              <button
                onClick={handleAttachExistingContract}
                className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
              >
                Adresi Bağla
              </button>
            </div>
          </section>
        )}

        {contractAddress && validatedAddress !== contractAddress && (
          <section role="status" className="obsidian-card rounded-2xl p-5 text-sm">
            <strong>{readError || "Monad Testnet üzerindeki sözleşme kontrol ediliyor…"}</strong>
            <p className="my-3 break-all font-mono">{contractAddress}</p>
            {readError && <div className="flex flex-wrap items-center gap-4">
              <button type="button" disabled={isLoadingChain} onClick={() => fetchChainState()}
                className="rounded-xl bg-white px-4 py-2 text-black">Yeniden dene</button>
              {isAddress(ENV_CONTRACT_ADDRESS) && contractAddress.toLowerCase() !== ENV_CONTRACT_ADDRESS.toLowerCase() && (
                <button type="button" disabled={isLoadingChain} className="rounded-xl border p-3"
                  onClick={() => {
                    setReadError("");
                    setManualAddressInput(ENV_CONTRACT_ADDRESS);
                    setLastReceipt(null);
                    setContractAddress(ENV_CONTRACT_ADDRESS as Address);
                  }}>Varsayılan sözleşmeyi kontrol et ({shortAddr(ENV_CONTRACT_ADDRESS as Address)})</button>
              )}
              <span>Üstteki Değiştir ile mevcut LoopPay sözleşme adresini kontrol edin.</span>
            </div>}
          </section>
        )}
        {contractAddress && validatedAddress === contractAddress && (
          <>
            {/* Segmented Tab Bar */}
            <div className="flex flex-wrap gap-1.5 rounded-2xl border border-white/[0.08] bg-[#111114] p-1.5">
              <button
                onClick={() => setActiveTab("pos")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  activeTab === "pos"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                <CreditCard className="h-3.5 w-3.5" />
                <span>POS & LoopAI</span>
              </button>

              <button
                onClick={() => setActiveTab("network")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  activeTab === "network"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                <Gift className="h-3.5 w-3.5" />
                <span>Kredi Gönder & Esnaf Ekle</span>
              </button>

              <button
                onClick={() => setActiveTab("analytics")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  activeTab === "analytics"
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span>Esnaf Kasaları & Akış</span>
              </button>
            </div>

            {/* TAB 1: POS & LOOPAI */}
            {activeTab === "pos" && (
              <>
                {merchants.length === 0 ? (
                  <div className="obsidian-card rounded-3xl p-8 text-center">
                    <Store className="mx-auto mb-3 h-7 w-7 text-zinc-300" />
                    <h2 className="text-lg font-bold text-white">
                      3&apos;lü Esnaf Ağını Başlatın
                    </h2>
                    <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                      Kahve Evi, Sinema ve Restoran kasalarını tek işlemle oluşturun.
                    </p>

                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs">
                        <span className="text-zinc-400">Fiyat (MON):</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.02"
                          value={bootstrapPriceMon}
                          onChange={(e) => setBootstrapPriceMon(e.target.value)}
                          className="w-16 rounded-lg border border-white/15 bg-white/5 px-2 py-1 font-mono text-white focus:outline-none"
                        />
                      </div>

                      <button
                        onClick={handleBootstrapTrio}
                        disabled={busyAction === "bootstrap"}
                        className="flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:opacity-60"
                      >
                        <PlusCircle className="h-4 w-4" />
                        <span>
                          {busyAction === "bootstrap"
                            ? txStage === "wallet"
                              ? "MetaMask Onayı..."
                              : "Zincire Yazılıyor..."
                            : "Üçlüyü Başlat"}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-6 lg:grid-cols-12">
                    {/* LEFT 7 COLS: MERCHANTS & LOOPAI */}
                    <div className="space-y-5 lg:col-span-7">
                      <div>
                        <div className="mb-2.5 flex items-center justify-between">
                          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                            İşletmeler
                          </h2>
                          <span className="text-[11px] text-zinc-500">
                            {merchants.length} Aktif
                          </span>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-3">
                          {merchants.map((m) => {
                            const isSelected =
                              selectedMerchant?.id.toString() === m.id.toString();
                            const hasCredit = customer.creditBalance > BigInt(0);
                            const isLockedOrigin =
                              hasCredit && customer.lastCreditMerchantId === m.id;
                            const isDiscountReady = hasCredit && !isLockedOrigin;
                            const visitedHere = visitedSet.has(m.id.toString());
                            const isJackpotStop =
                              Number(customer.currentLoopCount) === 2 && !visitedHere;
                            const isHappyHour = Number(m.poolContributionBps) >= 3500;
                            const mintedPreview =
                              (((m.itemPrice * m.poolContributionBps) / BigInt(10000)) *
                                BigInt(7000)) /
                              BigInt(10000);

                            return (
                              <button
                                key={m.id.toString()}
                                type="button"
                                onClick={() => setSelectedMerchantId(m.id.toString())}
                                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                                  isSelected
                                    ? "border-white bg-[#18181d]"
                                    : "border-white/[0.08] bg-[#111114] hover:border-white/25"
                                }`}
                              >
                                <div className="space-y-2.5">
                                  <div className="flex items-center justify-between">
                                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.05]">
                                      {getCategoryIcon(m.category)}
                                    </div>
                                    {isHappyHour ? (
                                      <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white">
                                        %{(Number(m.poolContributionBps) / 100).toFixed(0)} Bonus
                                      </span>
                                    ) : isJackpotStop ? (
                                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                        3/3 Jackpot
                                      </span>
                                    ) : isDiscountReady ? (
                                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                        İndirim
                                      </span>
                                    ) : isLockedOrigin ? (
                                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                                        Kilitli
                                      </span>
                                    ) : visitedHere ? (
                                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                                        ✓ Gidildi
                                      </span>
                                    ) : null}
                                  </div>

                                  <div>
                                    <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                                      {m.category}
                                    </p>
                                    <h3 className="mt-0.5 text-sm font-bold text-white">
                                      {m.name}
                                    </h3>
                                    <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-400">
                                      {m.menuItem}
                                    </p>
                                  </div>
                                </div>

                                <div className="mt-3 space-y-2 border-t border-white/[0.07] pt-2.5">
                                  <div className="flex items-baseline justify-between">
                                    <span className="font-mono text-[10px] text-zinc-400">
                                      +{formatMon(mintedPreview)} Kredi
                                    </span>
                                    <span className="font-mono text-xs font-bold text-white">
                                      {formatMon(m.itemPrice)} MON
                                    </span>
                                  </div>

                                  <div
                                    role="button"
                                    tabIndex={0}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (busyAction !== `hh-${m.id.toString()}`) {
                                        handleToggleHappyHour(m);
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.stopPropagation();
                                        handleToggleHappyHour(m);
                                      }
                                    }}
                                    className={`flex items-center justify-between rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                                      isHappyHour
                                        ? "border-white/30 bg-white/10 text-white"
                                        : "border-white/[0.08] bg-white/[0.02] text-zinc-500 hover:border-white/20 hover:text-zinc-300"
                                    }`}
                                  >
                                    <span>Happy Hour</span>
                                    <span className="font-mono">
                                      {busyAction === `hh-${m.id.toString()}`
                                        ? "..."
                                        : isHappyHour
                                        ? "%40 Aktif"
                                        : "%40 Aç"}
                                    </span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* LOOPAI ASSISTANT */}
                      <div className="obsidian-card rounded-3xl p-5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/[0.07] text-zinc-200">
                              <Bot className="h-4 w-4" />
                            </div>
                            <h3 className="text-sm font-bold text-white">
                              LoopAI Rota Asistanı
                            </h3>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {[
                              "Kahveden sonra sinemaya gideyim",
                              "Sıradaki en kârlı durak?",
                            ].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => handleAskLoopAi(preset)}
                                className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] text-zinc-400 transition hover:border-white/25 hover:text-white"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Chat Thread */}
                        <div className="mt-3.5 max-h-56 space-y-2.5 overflow-y-auto rounded-2xl border border-white/[0.06] bg-[#0b0b0e] p-3.5">
                          {aiMessages.length === 0 ? (
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="space-y-0.5">
                                <p className="text-xs font-semibold text-white">
                                  {defaultAiSuggestion.title}
                                </p>
                                <p className="text-xs text-zinc-400">
                                  {defaultAiSuggestion.text}
                                </p>
                              </div>
                              {defaultAiSuggestion.actionMerchantId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedMerchantId(
                                      defaultAiSuggestion.actionMerchantId!
                                    )
                                  }
                                  className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-[11px] font-semibold text-black transition hover:bg-zinc-200"
                                >
                                  {defaultAiSuggestion.actionLabel}
                                </button>
                              )}
                            </div>
                          ) : (
                            aiMessages.map((msg) =>
                              msg.role === "user" ? (
                                <div key={msg.id} className="flex justify-end">
                                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-white px-3.5 py-2 text-xs font-medium text-black">
                                    {msg.text}
                                  </div>
                                </div>
                              ) : (
                                <div
                                  key={msg.id}
                                  className="animate-receipt rounded-2xl rounded-tl-sm border border-white/[0.08] bg-[#141418] p-3.5"
                                >
                                  {msg.title && (
                                    <p className="text-xs font-semibold text-white">
                                      {msg.title}
                                    </p>
                                  )}
                                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                                    {msg.text}
                                  </p>
                                  {(msg.actionMerchantId || msg.actionTab) && (
                                    <div className="mt-2.5 flex justify-end">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (msg.actionMerchantId) {
                                            setSelectedMerchantId(msg.actionMerchantId);
                                            setActiveTab("pos");
                                          } else if (msg.actionTab) {
                                            setActiveTab(msg.actionTab);
                                          }
                                        }}
                                        className="rounded-xl bg-white px-3.5 py-1.5 text-[11px] font-semibold text-black transition hover:bg-zinc-200"
                                      >
                                        {msg.actionLabel}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )
                            )
                          )}

                          {aiThinking && (
                            <div className="text-[11px] text-zinc-500">
                              Hesaplanıyor...
                            </div>
                          )}
                        </div>

                        {/* Chat Input */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleAskLoopAi(aiInput);
                          }}
                          className="mt-3 flex gap-2"
                        >
                          <input
                            type="text"
                            value={aiInput}
                            onChange={(e) => setAiInput(e.target.value)}
                            placeholder="Örn: Kahveden sonra sinemaya gideyim..."
                            className="flex-1 rounded-xl border border-white/10 bg-[#0b0b0e] px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-white/30 focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Sor</span>
                          </button>
                        </form>
                      </div>

                      {/* Confirmed Receipt */}
                      {lastReceipt && (
                        <div className="animate-receipt obsidian-card rounded-2xl p-4">
                          <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                            <div className="flex items-center gap-2">
                              <Receipt className="h-4 w-4 text-emerald-400" />
                              <span className="text-xs font-semibold text-white">
                                Onaylanmış POS Fişi • {lastReceipt.merchantName}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-zinc-400">
                              {lastReceipt.latencyMs} ms
                            </span>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 font-mono text-xs text-zinc-300">
                            <span>Ödenen: {lastReceipt.paidMon} MON</span>
                            {Number(lastReceipt.savedMon) > 0 && (
                              <span className="text-emerald-400">
                                İndirim: -{lastReceipt.savedMon} MON
                              </span>
                            )}
                            <span>Yeni Kredi: +{lastReceipt.mintedCreditMon} MON</span>
                          </div>

                          {lastReceipt.completedFullLoop && (
                            <div className="mt-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-center text-xs font-semibold text-emerald-300">
                              3/3 Tam Tur Tamamlandı — Jackpot Ödülü Cüzdanınıza Yattı!
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* RIGHT 5 COLS: PHYSICAL POS TERMINAL */}
                    {selectedMerchant && posCalc && (
                      <div className="lg:col-span-5">
                        <div className="pos-device sticky top-24 rounded-[26px] p-5 text-white sm:p-6">
                          <div className="flex items-center justify-between border-b border-white/[0.08] pb-3.5">
                            <div className="flex items-center gap-2">
                              <span className="h-2 w-2 rounded-full bg-emerald-400" />
                              <span className="font-mono text-[11px] font-medium text-zinc-400">
                                POS #{selectedMerchant.id.toString().padStart(2, "0")}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-zinc-400">
                              <Wifi className="h-3.5 w-3.5" />
                              <span className="font-mono text-[10px]">TEMASSIZ</span>
                            </div>
                          </div>

                          <div className="mt-4 flex items-center justify-between gap-3">
                            <div>
                              <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                                {selectedMerchant.category}
                              </p>
                              <h3 className="mt-0.5 text-lg font-bold text-white">
                                {selectedMerchant.name}
                              </h3>
                              <p className="text-xs text-zinc-400">
                                {selectedMerchant.menuItem}
                              </p>
                            </div>
                            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04]">
                              {getCategoryIcon(selectedMerchant.category, "h-5 w-5")}
                            </div>
                          </div>

                          {/* Crisp White Receipt Paper */}
                          <div className="thermal-receipt mt-5 space-y-2 rounded-2xl p-4 font-mono text-xs">
                            <div className="flex justify-between text-zinc-500">
                              <span>Etiket Fiyatı</span>
                              <span
                                className={
                                  posCalc.canRedeemHere
                                    ? "line-through opacity-60"
                                    : "font-semibold text-zinc-900"
                                }
                              >
                                {formatMon(selectedMerchant.itemPrice)} MON
                              </span>
                            </div>

                            {posCalc.canRedeemHere && (
                              <div className="flex justify-between font-semibold text-emerald-700">
                                <span>LoopKredi İndirimi</span>
                                <span>-{formatMon(posCalc.discountWei)} MON</span>
                              </div>
                            )}

                            {posCalc.isSameOriginShop && (
                              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                                <span>Kredi ({formatMon(customer.creditBalance)} MON)</span>
                                <span>Diğer esnafta geçerli</span>
                              </div>
                            )}

                            <div className="border-t border-dashed border-zinc-300 pt-2.5">
                              <div className="flex items-baseline justify-between">
                                <span className="font-sans text-xs font-bold uppercase text-zinc-700">
                                  ÖDENECEK
                                </span>
                                <span className="text-2xl font-bold text-zinc-950">
                                  {formatMon(posCalc.netPayableWei)} MON
                                </span>
                              </div>
                            </div>

                            <div className="space-y-1 border-t border-zinc-200 pt-2 text-[11px] text-zinc-500">
                              <div className="flex justify-between">
                                <span>Esnafa Net Ödeme</span>
                                <span className="font-medium text-zinc-800">
                                  {formatMon(posCalc.merchantDirectWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Kazanılacak Kredi</span>
                                <span className="font-semibold text-zinc-900">
                                  +{formatMon(posCalc.nextCreditWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Jackpot Havuzuna</span>
                                <span className="font-medium text-zinc-800">
                                  +{formatMon(posCalc.jackpotAddWei)} MON
                                </span>
                              </div>
                            </div>
                          </div>

                          {posCalc.triggersJackpot && (
                            <div className="mt-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-center text-xs font-semibold text-emerald-300">
                              3/3 Son Durak — Bu ödemeyle Jackpot ödülü anında dağılır!
                            </div>
                          )}

                          <div className="mt-5 space-y-2.5">
                            <button
                              type="button"
                              disabled={
                                busyAction === `pay-${selectedMerchant.id.toString()}`
                              }
                              onClick={() =>
                                handlePosCheckout(
                                  selectedMerchant,
                                  posCalc.canRedeemHere
                                )
                              }
                              className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-bold transition active:scale-[0.99] disabled:opacity-60 ${
                                posCalc.triggersJackpot
                                  ? "bg-emerald-400 text-black hover:bg-emerald-300"
                                  : "bg-white text-black hover:bg-zinc-200"
                              }`}
                            >
                              <CreditCard className="h-4 w-4" />
                              <span>
                                {busyAction ===
                                `pay-${selectedMerchant.id.toString()}`
                                  ? txStage === "wallet"
                                    ? "MetaMask Onayı Bekleniyor..."
                                    : "Monad Ağında Onaylanıyor..."
                                  : posCalc.canRedeemHere
                                  ? `İndirimli Öde (${formatMon(
                                      posCalc.netPayableWei
                                    )} MON)`
                                  : `POS İle Öde (${formatMon(
                                      posCalc.netPayableWei
                                    )} MON)`}
                              </span>
                            </button>

                            {posCalc.isSameOriginShop && (
                              <button
                                type="button"
                                disabled={
                                  busyAction ===
                                  `rule-${selectedMerchant.id.toString()}`
                                }
                                onClick={() => handleTestSameShopRule(selectedMerchant)}
                                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] py-2.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.08]"
                              >
                                <Lock className="h-3.5 w-3.5" />
                                <span>
                                  {busyAction ===
                                  `rule-${selectedMerchant.id.toString()}`
                                    ? "Kontrol Ediliyor..."
                                    : "Aynı Dükkân Kredi Kilidini Test Et"}
                                </span>
                              </button>
                            )}

                            {sameShopRevertProof?.merchantId ===
                              selectedMerchant.id.toString() && (
                              <div className="animate-receipt rounded-xl border border-rose-500/35 bg-rose-950/40 p-3 text-xs text-rose-200">
                                <p className="font-semibold">Kontrat Reddetti:</p>
                                <p className="mt-0.5 font-mono text-[11px] opacity-90">
                                  {sameShopRevertProof.reason}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* TAB 2: GIFT CREDIT & REGISTER NEW MERCHANT */}
            {activeTab === "network" && (
              <div className="grid gap-6 md:grid-cols-2">
                <form
                  onSubmit={handleGiftCredit}
                  className="obsidian-card flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-bold text-white">
                      <Gift className="h-4 w-4 text-zinc-300" />
                      <span>Kredini Arkadaşına Gönder</span>
                    </div>
                    <p className="text-xs text-zinc-400">
                      Kazandığın krediyi farklı bir cüzdana anında aktarabilirsin.
                    </p>

                    <div className="rounded-2xl border border-white/[0.06] bg-[#0b0b0e] p-3.5 text-xs">
                      <span className="text-zinc-400">Aktif Kredin: </span>
                      <strong className="font-mono text-sm text-emerald-300">
                        {formatMon(customer.creditBalance)} MON
                      </strong>
                      {creditOriginMerchant && (
                        <p className="mt-1 text-[11px] text-zinc-500">
                          {creditOriginMerchant.name} dışındaki esnaflarda geçerli.
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">
                        Alıcı Cüzdan Adresi
                      </label>
                      <input
                        type="text"
                        required
                        value={friendAddress}
                        onChange={(e) => setFriendAddress(e.target.value)}
                        className="w-full rounded-xl border border-white/10 bg-[#0b0b0e] px-3.5 py-2.5 font-mono text-xs text-white focus:border-white/30 focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busyAction === "gift" || customer.creditBalance <= BigInt(0)
                    }
                    className="mt-5 w-full rounded-xl bg-white py-3 text-xs font-bold text-black transition hover:bg-zinc-200 disabled:opacity-35"
                  >
                    {busyAction === "gift"
                      ? "Gönderiliyor..."
                      : `Krediyi Gönder (${formatMon(customer.creditBalance)} MON)`}
                  </button>
                </form>

                <form
                  onSubmit={handleRegisterMerchant}
                  className="obsidian-card flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-bold text-white">
                      <PlusCircle className="h-4 w-4 text-zinc-300" />
                      <span>Yeni Esnaf Ekle</span>
                    </div>
                    <p className="text-xs text-zinc-400">
                      Ortak havuza yeni bir işletme kaydedin.
                    </p>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          İşletme Adı
                        </label>
                        <input
                          type="text"
                          required
                          value={newMName}
                          onChange={(e) => setNewMName(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#0b0b0e] px-3 py-2 text-xs text-white focus:border-white/30 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Kategori
                        </label>
                        <input
                          type="text"
                          required
                          value={newMCat}
                          onChange={(e) => setNewMCat(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#0b0b0e] px-3 py-2 text-xs text-white focus:border-white/30 focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Ürün / Menü
                        </label>
                        <input
                          type="text"
                          required
                          value={newMItem}
                          onChange={(e) => setNewMItem(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#0b0b0e] px-3 py-2 text-xs text-white focus:border-white/30 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Fiyat (MON)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={newMPrice}
                          onChange={(e) => setNewMPrice(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#0b0b0e] px-3 py-2 font-mono text-xs text-white focus:border-white/30 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Havuz Payı (%)
                        </label>
                        <input
                          type="number"
                          min="5"
                          max="50"
                          required
                          value={newMContribPct}
                          onChange={(e) => setNewMContribPct(e.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#0b0b0e] px-3 py-2 font-mono text-xs text-white focus:border-white/30 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "registerMerchant"}
                    className="mt-5 w-full rounded-xl bg-white py-3 text-xs font-bold text-black transition hover:bg-zinc-200 disabled:opacity-50"
                  >
                    {busyAction === "registerMerchant"
                      ? "Kaydediliyor..."
                      : "İşletmeyi Ekle"}
                  </button>
                </form>
              </div>
            )}

            {/* TAB 3: MERCHANT EARNINGS & LIVE ON-CHAIN ACTIVITY */}
            {activeTab === "analytics" && (
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="obsidian-card space-y-3.5 rounded-3xl p-6 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-zinc-300" />
                    <h3 className="text-sm font-bold text-white">
                      Esnaf Gelir Tablosu
                    </h3>
                  </div>

                  {merchants.length === 0 ? (
                    <p className="text-xs text-zinc-500">Henüz kayıtlı işletme yok.</p>
                  ) : (
                    <div className="space-y-3">
                      {merchants.map((m) => (
                        <div
                          key={m.id.toString()}
                          className="rounded-2xl border border-white/[0.07] bg-[#0b0b0e] p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              {getCategoryIcon(m.category)}
                              <div>
                                <p className="text-sm font-bold text-white">
                                  {m.name}
                                </p>
                                <p className="font-mono text-[11px] text-zinc-500">
                                  {shortAddr(m.wallet)}
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="font-mono text-sm font-bold text-white">
                                {formatMon(m.directRevenueEarned + m.bonusRevenueEarned)} MON
                              </p>
                              <p className="text-[10px] text-zinc-500">Toplam Ciro</p>
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-2.5 text-center text-[11px]">
                            <div>
                              <span className="text-zinc-500">Satış: </span>
                              <strong className="text-white">
                                {m.totalSalesCount.toString()}
                              </strong>
                            </div>
                            <div>
                              <span className="text-zinc-500">Ağ Müşterisi: </span>
                              <strong className="text-zinc-200">
                                {m.loopTrafficCount.toString()}
                              </strong>
                            </div>
                            <div>
                              <span className="text-zinc-500">Jackpot Payı: </span>
                              <strong className="font-mono text-emerald-300">
                                +{formatMon(m.bonusRevenueEarned)} MON
                              </strong>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="obsidian-card space-y-3.5 rounded-3xl p-6 lg:col-span-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">Son İşlemler</h3>
                    <ArrowRight className="h-4 w-4 text-zinc-500" />
                  </div>

                  {activities.length === 0 ? (
                    <p className="text-xs text-zinc-500">Henüz işlem yapılmadı.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {activities.map((act) => {
                        const m = merchantMap[act.merchantId.toString()];
                        return (
                          <div
                            key={act.id.toString()}
                            className="rounded-2xl border border-white/[0.07] bg-[#0b0b0e] p-3.5 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-white">
                                #{act.id.toString()} •{" "}
                                {m?.name || `Esnaf #${act.merchantId.toString()}`}
                              </span>
                              <span className="font-mono text-[11px] text-zinc-500">
                                {shortAddr(act.customer)}
                              </span>
                            </div>
                            <p className="mt-1 font-mono text-[11px] text-zinc-300">
                              {formatMon(act.cashPaid)} MON
                              {act.creditUsed > BigInt(0) && (
                                <span className="text-emerald-300">
                                  {" "}
                                  (-{formatMon(act.creditUsed)} indirim)
                                </span>
                              )}
                            </p>
                            {act.jackpotPaid > BigInt(0) && (
                              <p className="mt-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                                3/3 Jackpot • +{formatMon(act.jackpotPaid)} MON
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
