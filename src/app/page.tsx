"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  createWalletClient,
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
  CheckCircle2,
  Coffee,
  Copy,
  ExternalLink,
  Film,
  Flame,
  Gift,
  PlusCircle,
  RefreshCw,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingUp,
  Utensils,
  Wallet,
  Zap,
} from "lucide-react";
import { LOOP_PAY_ABI, LOOP_PAY_BYTECODE } from "@/lib/loopPayArtifact";
import {
  ensureMonadTestnet,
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

interface TxFeedback {
  type: "success" | "error" | "info";
  title: string;
  detail: string;
  txHash?: Hex;
  latencyMs?: number;
}

type ActiveTab = "pos" | "network" | "analytics";

const STORAGE_CONTRACT_KEY = "looppay_contract_address_v1";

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

export default function LoopPayPage() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("pos");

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

  // Live 100% On-Chain Protocol State (Zero Mock Data)
  const [merchants, setMerchants] = useState<OnChainMerchant[]>([]);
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
  const [isLoadingChain, setIsLoadingChain] = useState<boolean>(false);

  // Bootstrap trio base price (0.20 MON = represents $20 real-life checkout)
  const [bootstrapPriceMon, setBootstrapPriceMon] = useState<string>("0.2");

  // Revert proof card when testing same-shop credit lock
  const [sameShopRevertProof, setSameShopRevertProof] = useState<{
    merchantId: string;
    merchantName: string;
    reason: string;
  } | null>(null);

  // Gift credit form
  const [friendAddress, setFriendAddress] = useState<string>(
    "0x45C010c6CeCA359397c543FA60fe3d7596Ad3e07"
  );

  // Register custom merchant form
  const [newMName, setNewMName] = useState<string>("Kayseri Kitap & Plak Kafe");
  const [newMCat, setNewMCat] = useState<string>("Kitapçı");
  const [newMItem, setNewMItem] = useState<string>("Seçili Kitap & Kahve Paketi");
  const [newMPrice, setNewMPrice] = useState<string>("0.2");
  const [newMContribPct, setNewMContribPct] = useState<string>("25");

  // Feedback & TRUE Monad network latency (started AFTER MetaMask confirmation!)
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<TxFeedback | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [lastTxHash, setLastTxHash] = useState<Hex | null>(null);

  useEffect(() => {
    if (isAddress(ENV_CONTRACT_ADDRESS)) {
      setContractAddress(ENV_CONTRACT_ADDRESS as Address);
      setManualAddressInput(ENV_CONTRACT_ADDRESS);
      return;
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_CONTRACT_KEY);
      if (saved && isAddress(saved)) {
        setContractAddress(saved as Address);
        setManualAddressInput(saved);
      }
    } catch {
      // ignore storage errors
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

      setIsLoadingChain(true);
      try {
        const code = await publicClient.getCode({ address: activeContract });
        if (!code || code === "0x") {
          window.localStorage.removeItem(STORAGE_CONTRACT_KEY);
          setContractAddress(null);
          setFeedback({
            type: "error",
            title: "Bu adreste akıllı kontrat bulunamadı",
            detail: `${activeContract} bir cüzdan adresidir. Lütfen aşağıdaki mor "Tek Tıkla LoopPay Kontratını Deploy Et" butonunu kullanın.`,
          });
          setMerchants([]);
          setActivities([]);
          setIsLoadingChain(false);
          return;
        }

        const [
          merchantList,
          recentActs,
          resCredit,
          resJackpot,
          totVol,
          totCross,
          totLoops,
        ] = await Promise.all([
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "getAllMerchants",
          }),
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "getRecentActivities",
            args: [BigInt(12)],
          }),
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "reservedCreditPool",
          }),
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "reservedJackpotPool",
          }),
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "totalVolumeSettled",
          }),
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "totalCrossMerchantVisits",
          }),
          publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "totalFullLoopsCompleted",
          }),
        ]);

        setMerchants([...merchantList] as OnChainMerchant[]);
        setActivities([...recentActs] as OnChainActivity[]);
        setProtocolStats({
          reservedCreditPool: resCredit,
          reservedJackpotPool: resJackpot,
          totalVolumeSettled: totVol,
          totalCrossMerchantVisits: totCross,
          totalFullLoopsCompleted: totLoops,
        });

        if (activeAccount) {
          const cTuple = await publicClient.readContract({
            address: activeContract,
            abi: LOOP_PAY_ABI,
            functionName: "getCustomerState",
            args: [activeAccount],
          });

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
        setFeedback({
          type: "error",
          title: "Monad Testnet okuma hatası",
          detail: extractRevertReason(err),
        });
      } finally {
        setIsLoadingChain(false);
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

  const connectWallet = async () => {
    if (!window.ethereum) {
      setFeedback({
        type: "error",
        title: "MetaMask bulunamadı",
        detail: "Lütfen tarayıcınızda MetaMask eklentisinin açık olduğundan emin olun.",
      });
      return;
    }
    try {
      setBusyAction("connect");
      await ensureMonadTestnet(window.ethereum);
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as string[];
      const rawChain = (await window.ethereum.request({
        method: "eth_chainId",
      })) as string;
      setChainId(parseInt(rawChain, 16));

      if (accounts && accounts.length > 0 && isAddress(accounts[0])) {
        const addr = accounts[0] as Address;
        setAccount(addr);
        await refreshWalletInfo(addr);
        await fetchChainState(contractAddress, addr);
      }
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Cüzdan bağlantısı başarısız",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const getWalletClient = async (): Promise<{
    client: ReturnType<typeof createWalletClient>;
    signer: Address;
  }> => {
    if (!window.ethereum) {
      throw new Error("MetaMask bulunamadı.");
    }
    await ensureMonadTestnet(window.ethereum);
    const accounts = (await window.ethereum.request({
      method: "eth_requestAccounts",
    })) as string[];
    if (!accounts || accounts.length === 0 || !isAddress(accounts[0])) {
      throw new Error("Aktif MetaMask hesabı bulunamadı.");
    }
    const signer = accounts[0] as Address;
    setAccount(signer);
    setChainId(monadTestnet.id);
    const client = createWalletClient({
      account: signer,
      chain: monadTestnet,
      transport: custom(window.ethereum),
    });
    return { client, signer };
  };

  // Deploy LoopPay.sol directly from MetaMask — Stopwatch starts AFTER MetaMask confirm!
  const handleDeployContract = async () => {
    try {
      setIsDeploying(true);
      setBusyAction("deploy");
      const { client, signer } = await getWalletClient();

      setFeedback({
        type: "info",
        title: "MetaMask onayı bekleniyor...",
        detail: "LoopPay akıllı kontratını Monad Testnet'e yüklemek için MetaMask penceresini onaylayın.",
      });

      const hash = await client.deployContract({
        abi: LOOP_PAY_ABI,
        bytecode: LOOP_PAY_BYTECODE,
        account: signer,
        chain: monadTestnet,
      });

      // Start stopwatch ONLY once TX is broadcast to Monad Testnet!
      const t0 = performance.now();
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        pollingInterval: 450,
      });
      const elapsed = Math.round(performance.now() - t0);

      if (!receipt.contractAddress) {
        throw new Error("Kontrat adresi alınamadı.");
      }

      const deployedAddr = receipt.contractAddress;
      window.localStorage.setItem(STORAGE_CONTRACT_KEY, deployedAddr);
      setContractAddress(deployedAddr);
      setManualAddressInput(deployedAddr);
      setLastLatencyMs(elapsed);
      setLastTxHash(hash);

      setFeedback({
        type: "success",
        title: "LoopPay Akıllı Kontratı Monad Testnet'te Canlıya Alındı!",
        detail: `Kontrat Adresi: ${deployedAddr} — Gerçek Monad blok onay süresi: ${elapsed} ms.`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(deployedAddr, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Kontrat yükleme hatası",
        detail: extractRevertReason(err),
      });
    } finally {
      setIsDeploying(false);
      setBusyAction(null);
    }
  };

  const handleAttachExistingContract = async () => {
    const trimmed = manualAddressInput.trim();
    if (!isAddress(trimmed)) {
      setFeedback({
        type: "error",
        title: "Geçersiz kontrat adresi",
        detail: "Lütfen 0x ile başlayan 42 karakterlik geçerli bir kontrat adresi girin.",
      });
      return;
    }
    const addr = trimmed as Address;
    window.localStorage.setItem(STORAGE_CONTRACT_KEY, addr);
    setContractAddress(addr);
    await fetchChainState(addr, account);
  };

  // Initialize Coffee Shop + Cinema + Restaurant in 1 real Monad TX
  const handleBootstrapTrio = async () => {
    if (!contractAddress) return;
    try {
      setBusyAction("bootstrap");
      const { client, signer } = await getWalletClient();
      const baseWei = parseEther(bootstrapPriceMon.trim() || "0.2");

      // Use real connected wallet & distinct real secondary wallet if valid so MON settles cleanly
      const secondWallet: Address = isAddress(friendAddress)
        ? (friendAddress as Address)
        : signer;

      const { request } = await publicClient.simulateContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "bootstrapKayseriTrio",
        args: [signer, secondWallet, signer, baseWei],
        account: signer,
      });

      const hash = await client.writeContract(request);
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 450 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setLastTxHash(hash);
      setFeedback({
        type: "success",
        title: "3'lü Yerel Esnaf Koalisyonu Monad Testnet'te Kuruldu!",
        detail: `☕ Kayseri Kahve Evi, 🎬 Erciyes Sinema ve 🍔 Meydan Gurme Restoran tek ortak havuza bağlandı (${elapsed} ms).`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Koalisyon başlatma hatası",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  // Core POS Checkout (or On-Chain Same-Shop Revert Test!)
  const handlePayAtMerchant = async (m: OnChainMerchant, useCredit: boolean) => {
    if (!contractAddress) return;
    try {
      setBusyAction(`pay-${m.id.toString()}-${useCredit ? "cred" : "full"}`);
      const { client, signer } = await getWalletClient();

      // Compute exact payable value required
      let discount = BigInt(0);
      if (useCredit && customer.creditBalance > BigInt(0) && customer.lastCreditMerchantId !== m.id) {
        const maxRedeem = m.itemPrice / BigInt(2);
        discount = customer.creditBalance > maxRedeem ? maxRedeem : customer.creditBalance;
      }
      const payableCash = m.itemPrice - discount;

      // Simulate directly against LoopPay.sol on Monad Testnet RPC (triggers real Solidity revert if same-shop!)
      const { request } = await publicClient.simulateContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "payAtMerchant",
        args: [m.id, useCredit],
        value: payableCash,
        account: signer,
      });

      setSameShopRevertProof(null);

      // Check whether this checkout will complete 3/3 Full Loop
      const visitedIds = customer.currentLoopMerchants
        .slice(0, Number(customer.currentLoopCount))
        .map((x) => x.toString());
      const willCompleteFullLoop =
        Number(customer.currentLoopCount) === 2 && !visitedIds.includes(m.id.toString());

      const hash = await client.writeContract(request);
      // TRUE Monad confirmation speed timer (post-MetaMask confirm)
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 450 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setLastTxHash(hash);

      const poolContrib = (m.itemPrice * m.poolContributionBps) / BigInt(10000);
      const mintedCredit = (poolContrib * BigInt(7000)) / BigInt(10000);

      if (willCompleteFullLoop) {
        setFeedback({
          type: "success",
          title: `🎉 3/3 TAM TUR TAMAMLANDI! (${m.name})`,
          detail: `${formatMon(payableCash)} MON ödendi (${
            discount > BigInt(0) ? `${formatMon(discount)} MON LoopKredi indirimi düşüldü! ` : ""
          }). Ortak Ödül Havuzundan cüzdanınıza otomatik Tam Tur Nakit Cashback ve 3 esnafa da hız bonusu yatırıldı! Onay: ${elapsed} ms.`,
          txHash: hash,
          latencyMs: elapsed,
        });
      } else {
        setFeedback({
          type: "success",
          title: `${m.name} Ödemesi Onaylandı & Yeni LoopKredi Basıldı!`,
          detail: `Kasada ${formatMon(payableCash)} MON ödendi${
            discount > BigInt(0) ? ` (${formatMon(discount)} MON LoopKredi tasarrufu!)` : ""
          }. Şimdi diğer esnaflarda geçerli +${formatMon(mintedCredit)} MON yeni LoopKredi cüzdanınıza tanımlandı! (${elapsed} ms)`,
          txHash: hash,
          latencyMs: elapsed,
        });
      }

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      const reason = extractRevertReason(err);
      if (reason.toLowerCase().includes("ayni esnafta") || reason.toLowerCase().includes("looppay kurali")) {
        setSameShopRevertProof({
          merchantId: m.id.toString(),
          merchantName: m.name,
          reason,
        });
      }
      setFeedback({
        type: "error",
        title: "AKILLI KONTRAT İŞLEMİ REDDETTİ (ON-CHAIN REVERT)",
        detail: reason,
      });
    } finally {
      setBusyAction(null);
    }
  };

  // Gift active LoopCredit to a friend's wallet
  const handleGiftCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contractAddress) return;
    const target = friendAddress.trim();
    if (!isAddress(target)) {
      setFeedback({
        type: "error",
        title: "Geçersiz arkadaş cüzdan adresi",
        detail: "Lütfen 0x ile başlayan geçerli bir Monad Testnet adresi girin.",
      });
      return;
    }
    if (customer.creditBalance <= BigInt(0)) {
      setFeedback({
        type: "error",
        title: "Aktif LoopKredi yok",
        detail: "Önce bir esnaftan alışveriş yaparak LoopKredi kazanın.",
      });
      return;
    }

    try {
      setBusyAction("gift");
      const { client, signer } = await getWalletClient();
      const amount = customer.creditBalance;

      const { request } = await publicClient.simulateContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "giftCredit",
        args: [target as Address, amount],
        account: signer,
      });

      const hash = await client.writeContract(request);
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 450 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setLastTxHash(hash);
      setFeedback({
        type: "success",
        title: "LoopKredi Arkadaşına Paslandı!",
        detail: `${formatMon(amount)} MON değerindeki indirim kredisi ${shortAddr(target)} cüzdanına aktarıldı (${elapsed} ms). Arkadaşın şimdi diğer esnaflarda indirimli harcayabilir!`,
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
    }
  };

  // Register a brand-new merchant into the coalition
  const handleRegisterMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contractAddress) return;
    try {
      setBusyAction("registerMerchant");
      const { client, signer } = await getWalletClient();

      const priceWei = parseEther(newMPrice.trim() || "0.2");
      const contribBps = BigInt(Math.round(parseFloat(newMContribPct || "25") * 100));

      const { request } = await publicClient.simulateContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "registerMerchant",
        args: [
          newMName.trim(),
          newMCat.trim(),
          newMItem.trim(),
          signer,
          priceWei,
          contribBps,
        ],
        account: signer,
      });

      const hash = await client.writeContract(request);
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 450 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setLastTxHash(hash);
      setFeedback({
        type: "success",
        title: `"${newMName}" Koalisyon Ağına Katıldı!`,
        detail: `Yeni işletme zincire kaydedildi (${elapsed} ms). Artık diğer esnaflardan kazanılan krediler burada da geçerli!`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
      setActiveTab("pos");
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Esnaf kaydı başarısız",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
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

  const getCategoryIcon = (cat: string) => {
    const lower = cat.toLowerCase();
    if (lower.includes("kahve")) return <Coffee className="h-5 w-5 text-amber-300" />;
    if (lower.includes("sinema") || lower.includes("film"))
      return <Film className="h-5 w-5 text-[#b9adff]" />;
    if (lower.includes("restoran") || lower.includes("yemek") || lower.includes("burger"))
      return <Utensils className="h-5 w-5 text-emerald-300" />;
    return <Store className="h-5 w-5 text-sky-300" />;
  };

  const isWrongChain = chainId !== null && chainId !== monadTestnet.id;
  const creditOriginMerchant =
    customer.lastCreditMerchantId > BigInt(0)
      ? merchantMap[customer.lastCreditMerchantId.toString()]
      : undefined;

  return (
    <div className="min-h-screen pb-16 text-zinc-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#06080f]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#836EF9] to-emerald-500 shadow-lg shadow-[#836EF9]/25">
              <Repeat className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-bold tracking-tight text-white">
                  LoopPay
                </span>
                <span className="rounded-full border border-[#836EF9]/40 bg-[#836EF9]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#c4baff]">
                  Monad Testnet • 10143
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Esnaflar Arası Ortak Likidite & Bumerang Harcama Döngüsü
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {contractAddress && (
              <div className="flex items-center gap-1">
                <a
                  href={`${MONAD_EXPLORER_URL}/address/${contractAddress}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 rounded-l-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-[#836EF9]/50 hover:text-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Kontrat: {shortAddr(contractAddress)}</span>
                  <ExternalLink className="h-3 w-3 opacity-70" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(contractAddress);
                    setFeedback({
                      type: "info",
                      title: "Kontrat adresi kopyalandı!",
                      detail: contractAddress,
                    });
                  }}
                  className="flex items-center gap-1 rounded-r-lg border border-white/10 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#836EF9]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Kopyala</span>
                </button>
              </div>
            )}

            {contractAddress && (
              <button
                onClick={() => fetchChainState()}
                disabled={isLoadingChain}
                className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingChain ? "animate-spin text-[#836EF9]" : ""}`}
                />
                <span>Yenile</span>
              </button>
            )}

            {account ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#836EF9]/40 bg-[#836EF9]/15 px-3.5 py-1.5 text-xs">
                <Wallet className="h-3.5 w-3.5 text-[#b9adff]" />
                <span className="font-semibold text-white">{shortAddr(account)}</span>
                <span className="rounded-md bg-black/40 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  {formatMon(walletBalance, 3)} MON
                </span>
              </div>
            ) : (
              <button
                onClick={connectWallet}
                disabled={busyAction === "connect"}
                className="flex items-center gap-2 rounded-xl bg-[#836EF9] px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-[#836EF9]/30 transition hover:bg-[#725af6] disabled:opacity-60"
              >
                <Wallet className="h-4 w-4" />
                <span>{busyAction === "connect" ? "Bağlanıyor..." : "MetaMask Bağla"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6">
        {/* Wrong Chain Banner */}
        {isWrongChain && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
              <span>
                MetaMask farklı bir ağda. İşlem yapmak için <strong>Monad Testnet (10143)</strong> ağına geçin.
              </span>
            </div>
            <button
              onClick={connectWallet}
              className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
            >
              Monad Testnet&apos;e Geç
            </button>
          </div>
        )}

        {/* Live Feedback & True Monad Finality Latency Banner */}
        {feedback && (
          <div
            className={`rounded-2xl border p-4 shadow-lg transition ${
              feedback.type === "success"
                ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-100"
                : feedback.type === "error"
                ? "border-rose-500/50 bg-rose-950/50 text-rose-100"
                : "border-[#836EF9]/40 bg-[#836EF9]/15 text-indigo-100"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {feedback.type === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                ) : feedback.type === "error" ? (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                ) : (
                  <Zap className="mt-0.5 h-5 w-5 shrink-0 text-[#b9adff]" />
                )}
                <div className="space-y-1">
                  <p className="text-sm font-bold">{feedback.title}</p>
                  <p className="text-xs leading-relaxed opacity-90">{feedback.detail}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {feedback.latencyMs !== undefined && (
                  <span className="rounded-lg border border-emerald-400/30 bg-black/40 px-2.5 py-1 font-mono text-xs font-bold text-emerald-300">
                    ⚡ Monad Onayı: {feedback.latencyMs} ms
                  </span>
                )}
                {feedback.txHash && (
                  <a
                    href={`${MONAD_EXPLORER_URL}/tx/${feedback.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
                  >
                    <span>Monadscan TX</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  onClick={() => setFeedback(null)}
                  className="rounded-lg px-2 py-1 text-xs opacity-60 hover:opacity-100"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        )}

        {/* How LoopPay Works — 3-Step Visual Journey */}
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="flex items-start gap-3 rounded-xl bg-black/30 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15">
                <Coffee className="h-5 w-5 text-amber-300" />
              </div>
              <div>
                <p className="text-xs font-bold text-white">
                  1. Kahvecide Öde → Kredi Üret
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Kahvecide ödediğin paranın %75&apos;i anında esnafa gider, %25&apos;i ortak havuza girip sana <strong>diğer dükkânlarda geçerli LoopKredi</strong> açar.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl bg-black/30 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#836EF9]/20">
                <Film className="h-5 w-5 text-[#c4baff]" />
              </div>
              <div>
                <p className="text-xs font-bold text-white">
                  2. Sinemada İndirimli Kullan
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  Kontrat aynı dükkânda kullanımı kilitler! Sinemaya geçtiğinde kredin otomatik düşer, sinema sıfır reklam maliyetiyle müşteri kazanır.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl bg-black/30 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15">
                <Utensils className="h-5 w-5 text-emerald-300" />
              </div>
              <div>
                <p className="text-xs font-bold text-white">
                  3. Restoranda 3/3 Tam Tur Jackpot!
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  3 farklı esnafı tamamladığın saniye kontrat hem senin cüzdanına <strong>MON Nakit Ödülü</strong> hem de 3 esnafa <strong>Hız Bonusu</strong> dağıtır!
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Step 1: Deploy LoopPay Contract if not configured yet */}
        {!contractAddress && (
          <section className="rounded-2xl border border-[#836EF9]/50 bg-gradient-to-br from-[#836EF9]/15 via-[#0f1122] to-[#080a14] p-6 shadow-xl">
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#836EF9]/20 px-3 py-1 text-xs font-semibold text-[#c4baff]">
                  <Zap className="h-3.5 w-3.5" /> Adım 1: Canlı Akıllı Kontrat Kurulumu
                </span>
                <h2 className="text-xl font-bold text-white">
                  LoopPay.sol Kontratını Monad Testnet&apos;e Yükleyin
                </h2>
                <p className="max-w-xl text-xs leading-relaxed text-zinc-300">
                  Sıfır sahte veri! Tüm esnaf kasaları, çapraz kredi kuralları ve 3/3 tam tur ödül havuzu doğrudan Monad Testnet üzerinde çalışır.
                </p>
              </div>

              <button
                onClick={handleDeployContract}
                disabled={isDeploying}
                className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#836EF9] px-5 py-3 text-sm font-bold text-white shadow-lg shadow-[#836EF9]/30 transition hover:bg-[#725af6] disabled:opacity-60"
              >
                <Flame className="h-4 w-4" />
                <span>
                  {isDeploying
                    ? "Monad Testnet'e Yükleniyor..."
                    : "Tek Tıkla LoopPay Kontratını Deploy Et"}
                </span>
              </button>
            </div>

            <div className="mt-5 flex flex-col gap-2 border-t border-white/10 pt-4 sm:flex-row">
              <input
                type="text"
                value={manualAddressInput}
                onChange={(e) => setManualAddressInput(e.target.value)}
                placeholder="Veya mevcut LoopPay kontrat adresini yapıştırın (0x...)"
                className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-[#836EF9] focus:outline-none"
              />
              <button
                onClick={handleAttachExistingContract}
                className="rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                Adresi Bağla
              </button>
            </div>
          </section>
        )}

        {/* Customer Personal Loop Wallet & Live Protocol Metrics */}
        {contractAddress && (
          <>
            {/* Customer Active Loop Passport */}
            <section className="rounded-2xl border border-[#836EF9]/40 bg-gradient-to-r from-[#111328] via-[#13172e] to-[#0c1a1c] p-5 shadow-lg">
              <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-emerald-500/20 px-3 py-0.5 text-xs font-bold text-emerald-300">
                      Aktif LoopKredi: {formatMon(customer.creditBalance)} MON
                    </span>
                    <span className="rounded-full bg-[#836EF9]/20 px-3 py-0.5 text-xs font-semibold text-[#c4baff]">
                      Tamamlanan 3/3 Tur: {customer.completedLoops.toString()}x
                    </span>
                    {lastLatencyMs !== null && (
                      <span className="rounded-full border border-emerald-400/30 bg-black/40 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                        ⚡ Son İşlem: {lastLatencyMs} ms
                      </span>
                    )}
                  </div>

                  <h2 className="text-lg font-bold text-white">
                    {customer.creditBalance > BigInt(0) && creditOriginMerchant
                      ? `${creditOriginMerchant.name}'den kazandığın ${formatMon(
                          customer.creditBalance
                        )} MON kredin diğer esnaflarda kullanıma hazır!`
                      : "Herhangi bir esnaftan ilk alışverişini yap, diğer dükkânlarda geçerli LoopKredi kazan!"}
                  </h2>

                  <p className="text-xs text-zinc-300">
                    Toplam İndirim Tasarrufun:{" "}
                    <strong className="font-mono text-emerald-300">
                      {formatMon(customer.totalDiscountSaved)} MON
                    </strong>{" "}
                    • Kazanılan Tam Tur Cashback:{" "}
                    <strong className="font-mono text-amber-300">
                      {formatMon(customer.totalCashbackEarned)} MON
                    </strong>
                  </p>
                </div>

                {/* 3-Stop Loop Progress Stepper */}
                <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-black/40 p-3.5">
                  {[0, 1, 2].map((idx) => {
                    const mId = customer.currentLoopMerchants[idx];
                    const visitedM =
                      idx < Number(customer.currentLoopCount) && mId > BigInt(0)
                        ? merchantMap[mId.toString()]
                        : undefined;

                    return (
                      <React.Fragment key={idx}>
                        <div
                          className={`flex min-w-[92px] flex-col items-center rounded-xl border px-3 py-2 text-center transition ${
                            visitedM
                              ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                              : "border-white/10 bg-white/[0.03] text-zinc-400"
                          }`}
                        >
                          <span className="text-[10px] font-bold uppercase">
                            Durak {idx + 1}/3
                          </span>
                          <span className="mt-0.5 line-clamp-1 text-xs font-semibold text-white">
                            {visitedM ? visitedM.category : "Bekliyor"}
                          </span>
                        </div>
                        {idx < 2 && (
                          <ArrowRight className="h-4 w-4 shrink-0 text-zinc-500" />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 4 Live On-Chain Coalition Metrics */}
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-2xl border border-white/10 bg-[#0b0e1a] p-4">
                <p className="text-[11px] text-zinc-400">Toplam Esnaf Cirosu (On-Chain)</p>
                <p className="mt-1 font-mono text-xl font-bold text-white">
                  {formatMon(protocolStats.totalVolumeSettled)} MON
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0b0e1a] p-4">
                <p className="text-[11px] text-zinc-400">Esnaflar Arası Paslanan Müşteri</p>
                <p className="mt-1 text-xl font-bold text-emerald-400">
                  {protocolStats.totalCrossMerchantVisits.toString()} Ziyaret
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0b0e1a] p-4">
                <p className="text-[11px] text-zinc-400">Kilitli Ortak Kredi & Ödül Havuzu</p>
                <p className="mt-1 font-mono text-xl font-bold text-[#c4baff]">
                  {formatMon(
                    protocolStats.reservedCreditPool + protocolStats.reservedJackpotPool
                  )}{" "}
                  MON
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0b0e1a] p-4">
                <p className="text-[11px] text-zinc-400">Tamamlanan 3/3 Tam Turlar</p>
                <div className="mt-1 flex items-center justify-between">
                  <p className="font-mono text-xl font-bold text-amber-300">
                    {protocolStats.totalFullLoopsCompleted.toString()} Tur
                  </p>
                  {lastTxHash && (
                    <a
                      href={`${MONAD_EXPLORER_URL}/tx/${lastTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] text-[#b9adff] underline hover:text-white"
                    >
                      Son TX ↗
                    </a>
                  )}
                </div>
              </div>
            </section>

            {/* Navigation Tabs */}
            <div className="flex flex-wrap gap-2 rounded-2xl border border-white/10 bg-[#0b0e1a] p-1.5">
              <button
                onClick={() => setActiveTab("pos")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeTab === "pos"
                    ? "bg-[#836EF9] text-white shadow-md shadow-[#836EF9]/25"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Store className="h-4 w-4" />
                <span>1. Esnaf Kasası & Döngüde Harca ({merchants.length})</span>
              </button>

              <button
                onClick={() => setActiveTab("network")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeTab === "network"
                    ? "bg-[#836EF9] text-white shadow-md shadow-[#836EF9]/25"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Gift className="h-4 w-4" />
                <span>2. Arkadaşına Kredi Pasla & Yeni Esnaf Ekle</span>
              </button>

              <button
                onClick={() => setActiveTab("analytics")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition ${
                  activeTab === "analytics"
                    ? "bg-[#836EF9] text-white shadow-md shadow-[#836EF9]/25"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>3. Esnaf Kazançları & Canlı Zincir Akışı</span>
              </button>
            </div>

            {/* TAB 1: MERCHANT POS & LOOP CHECKOUT */}
            {activeTab === "pos" && (
              <div className="space-y-5">
                {merchants.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#836EF9]/50 bg-[#0b0e1a] p-8 text-center">
                    <Sparkles className="mx-auto mb-3 h-9 w-9 text-[#836EF9]" />
                    <h3 className="text-lg font-bold text-white">
                      3&apos;lü Yerel Esnaf Koalisyonunu Monad Testnet&apos;te Başlatın
                    </h3>
                    <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-400">
                      Sıfır sahte veri! Tek işlemle <strong>☕ Kayseri Kahve Evi</strong>,{" "}
                      <strong>🎬 Erciyes Sinema</strong> ve{" "}
                      <strong>🍔 Meydan Gurme Restoran</strong> işletmelerini gerçek kontrata kaydedin.
                    </p>

                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs">
                        <span className="text-zinc-400">Standart Menü Fiyatı (MON):</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.02"
                          value={bootstrapPriceMon}
                          onChange={(e) => setBootstrapPriceMon(e.target.value)}
                          className="w-20 rounded bg-white/10 px-2 py-1 font-mono text-white focus:outline-none"
                        />
                      </div>

                      <button
                        onClick={handleBootstrapTrio}
                        disabled={busyAction === "bootstrap"}
                        className="flex items-center gap-2 rounded-xl bg-[#836EF9] px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-[#836EF9]/25 transition hover:bg-[#725af6] disabled:opacity-60"
                      >
                        <PlusCircle className="h-4 w-4" />
                        <span>
                          {busyAction === "bootstrap"
                            ? "Zincire Yazılıyor..."
                            : "Kahveci + Sinema + Restoran Üçlüsünü Kaydet"}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-5 md:grid-cols-3">
                    {merchants.map((m) => {
                      const hasCredit = customer.creditBalance > BigInt(0);
                      const isSameOriginShop =
                        hasCredit && customer.lastCreditMerchantId === m.id;
                      const canRedeemHere = hasCredit && !isSameOriginShop;

                      const maxRedeem = m.itemPrice / BigInt(2);
                      const discountWei = canRedeemHere
                        ? customer.creditBalance > maxRedeem
                          ? maxRedeem
                          : customer.creditBalance
                        : BigInt(0);
                      const netPayableWei = m.itemPrice - discountWei;

                      const poolContrib =
                        (m.itemPrice * m.poolContributionBps) / BigInt(10000);
                      const nextCreditWei = (poolContrib * BigInt(7000)) / BigInt(10000);

                      const visitedInCurrentLoop = visitedSet.has(m.id.toString());
                      const completesFullLoop =
                        Number(customer.currentLoopCount) === 2 && !visitedInCurrentLoop;

                      return (
                        <div
                          key={m.id.toString()}
                          className={`flex flex-col justify-between rounded-2xl border p-5 transition ${
                            completesFullLoop
                              ? "border-amber-400/60 bg-gradient-to-b from-amber-500/10 to-[#0b0e1a] shadow-lg shadow-amber-500/10"
                              : canRedeemHere
                              ? "border-emerald-500/50 bg-gradient-to-b from-emerald-500/10 to-[#0b0e1a]"
                              : "border-white/10 bg-[#0b0e1a]"
                          }`}
                        >
                          <div className="space-y-3.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5">
                                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5">
                                  {getCategoryIcon(m.category)}
                                </div>
                                <div>
                                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                                    {m.category} #{m.id.toString()}
                                  </span>
                                  <h3 className="text-base font-bold text-white">
                                    {m.name}
                                  </h3>
                                </div>
                              </div>

                              {visitedInCurrentLoop && (
                                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                                  ✓ Bu Turda Gidildi
                                </span>
                              )}
                            </div>

                            {completesFullLoop && (
                              <div className="flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-bold text-amber-200">
                                <Award className="h-4 w-4 shrink-0 text-amber-300" />
                                <span>
                                  3/3 Son Durak! Buradan alınca Otomatik Tam Tur MON Ödülü yatar!
                                </span>
                              </div>
                            )}

                            <div className="rounded-xl bg-black/40 p-3">
                              <p className="text-xs font-semibold text-zinc-200">
                                {m.menuItem}
                              </p>
                              <div className="mt-2 flex items-baseline justify-between">
                                <span className="text-[11px] text-zinc-400">
                                  Etiket Fiyatı:
                                </span>
                                <span
                                  className={`font-mono text-sm ${
                                    canRedeemHere
                                      ? "text-zinc-500 line-through"
                                      : "font-bold text-white"
                                  }`}
                                >
                                  {formatMon(m.itemPrice)} MON
                                </span>
                              </div>

                              {canRedeemHere && (
                                <>
                                  <div className="mt-1 flex items-baseline justify-between text-emerald-300">
                                    <span className="text-[11px] font-semibold">
                                      LoopKredi İndirimi:
                                    </span>
                                    <span className="font-mono text-xs font-bold">
                                      -{formatMon(discountWei)} MON
                                    </span>
                                  </div>
                                  <div className="mt-1.5 flex items-baseline justify-between border-t border-white/10 pt-1.5">
                                    <span className="text-xs font-bold text-white">
                                      Kasada Ödeyeceğin:
                                    </span>
                                    <span className="font-mono text-base font-extrabold text-emerald-300">
                                      {formatMon(netPayableWei)} MON
                                    </span>
                                  </div>
                                </>
                              )}
                            </div>

                            <div className="space-y-1 text-[11px] text-zinc-400">
                              <div className="flex justify-between">
                                <span>Esnafa Anında Net Ciro:</span>
                                <span className="font-mono text-zinc-200">
                                  %{(100 - Number(m.poolContributionBps) / 100).toFixed(0)} (
                                  {formatMon(m.itemPrice - poolContrib)} MON)
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Sonraki Dükkân İçin Üretilecek Kredi:</span>
                                <span className="font-mono font-semibold text-[#c4baff]">
                                  +{formatMon(nextCreditWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Diğer Esnaftan Gelen Müşteri:</span>
                                <span className="font-mono text-emerald-300">
                                  {m.loopTrafficCount.toString()} kişi
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="mt-4 space-y-2 border-t border-white/10 pt-4">
                            {canRedeemHere ? (
                              <button
                                onClick={() => handlePayAtMerchant(m, true)}
                                disabled={
                                  busyAction === `pay-${m.id.toString()}-cred`
                                }
                                className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-emerald-500 disabled:opacity-50"
                              >
                                {busyAction === `pay-${m.id.toString()}-cred`
                                  ? "Monad'da Onaylanıyor..."
                                  : `✨ LoopKredi İndirimiyle Öde (${formatMon(
                                      netPayableWei
                                    )} MON)`}
                              </button>
                            ) : (
                              <button
                                onClick={() => handlePayAtMerchant(m, false)}
                                disabled={
                                  busyAction === `pay-${m.id.toString()}-full`
                                }
                                className="w-full rounded-xl bg-[#836EF9] py-2.5 text-xs font-bold text-white shadow-md shadow-[#836EF9]/20 transition hover:bg-[#725af6] disabled:opacity-50"
                              >
                                {busyAction === `pay-${m.id.toString()}-full`
                                  ? "Monad'da Onaylanıyor..."
                                  : `Satın Al & LoopKredi Kazan (${formatMon(
                                      m.itemPrice
                                    )} MON)`}
                              </button>
                            )}

                            {/* Same-Shop Rule Enforcement Live Test Button */}
                            {isSameOriginShop && (
                              <button
                                type="button"
                                onClick={() => handlePayAtMerchant(m, true)}
                                disabled={
                                  busyAction === `pay-${m.id.toString()}-cred`
                                }
                                className="w-full rounded-xl border border-rose-500/40 bg-rose-500/10 py-2 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/20"
                              >
                                Krediyi Aynı Dükkânda Harcamayı Dene (Kontrat Testi)
                              </button>
                            )}

                            {sameShopRevertProof?.merchantId === m.id.toString() && (
                              <div className="rounded-xl border border-rose-500/50 bg-rose-950/60 p-2.5 text-[11px] text-rose-100">
                                <p className="font-bold text-rose-300">
                                  🚫 AKILLI KONTRAT ENGELLEDİ:
                                </p>
                                <p className="mt-0.5 font-mono text-[10px]">
                                  &quot;{sameShopRevertProof.reason}&quot;
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: GIFT CREDIT TO FRIEND & REGISTER NEW MERCHANT */}
            {activeTab === "network" && (
              <div className="grid gap-6 md:grid-cols-2">
                {/* Gift Credit to Friend */}
                <form
                  onSubmit={handleGiftCredit}
                  className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0b0e1a] p-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <Gift className="h-5 w-5 text-emerald-400" />
                      <span>Aktif LoopKredini Arkadaşına Pasla</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Kahveni içtin ama bugün sinemaya gidemiyor musun? Kazandığın{" "}
                      <strong>LoopKredi</strong> yanmasın — tek tıkla arkadaşının cüzdanına gönder; arkadaşın indirimli sinemaya gitsin, esnaf yine yeni müşteri kazansın!
                    </p>

                    <div className="rounded-xl bg-black/40 p-3 text-xs">
                      <span className="text-zinc-400">Gönderilebilir Kredin: </span>
                      <strong className="font-mono text-emerald-300">
                        {formatMon(customer.creditBalance)} MON
                      </strong>
                      {creditOriginMerchant && (
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Kaynak Kilit: {creditOriginMerchant.name} dışındaki tüm esnaflarda geçerli.
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-zinc-400">
                        Arkadaşının Cüzdan Adresi (0x...)
                      </label>
                      <input
                        type="text"
                        required
                        value={friendAddress}
                        onChange={(e) => setFriendAddress(e.target.value)}
                        placeholder="0x..."
                        className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busyAction === "gift" || customer.creditBalance <= BigInt(0)
                    }
                    className="mt-5 w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                  >
                    {busyAction === "gift"
                      ? "Gönderiliyor..."
                      : `LoopKrediyi Arkadaşına Gönder (${formatMon(
                          customer.creditBalance
                        )} MON)`}
                  </button>
                </form>

                {/* Register New Merchant */}
                <form
                  onSubmit={handleRegisterMerchant}
                  className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0b0e1a] p-5"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <PlusCircle className="h-5 w-5 text-[#836EF9]" />
                      <span>Koalisyona Yeni Esnaf / İşletme Ekle</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      LoopPay izinsiz (permissionless) bir yerel ticaret protokolüdür. Herhangi bir işletme reklam ajansına komisyon vermek yerine ortak havuza katılıp diğer dükkânların müşterilerini çekebilir.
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
                          className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Kategori (Kitapçı, Tatlıcı vb.)
                        </label>
                        <input
                          type="text"
                          required
                          value={newMCat}
                          onChange={(e) => setNewMCat(e.target.value)}
                          className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Öne Çıkan Ürün / Menü
                        </label>
                        <input
                          type="text"
                          required
                          value={newMItem}
                          onChange={(e) => setNewMItem(e.target.value)}
                          className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Ürün Fiyatı (MON)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={newMPrice}
                          onChange={(e) => setNewMPrice(e.target.value)}
                          className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-zinc-400">
                          Ortak Havuz Payı (% — Örn. 25)
                        </label>
                        <input
                          type="number"
                          min="5"
                          max="50"
                          required
                          value={newMContribPct}
                          onChange={(e) => setNewMContribPct(e.target.value)}
                          className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "registerMerchant"}
                    className="mt-5 w-full rounded-xl bg-[#836EF9] py-2.5 text-xs font-bold text-white transition hover:bg-[#725af6] disabled:opacity-50"
                  >
                    {busyAction === "registerMerchant"
                      ? "Zincire Kaydediliyor..."
                      : "İşletmeyi Monad Testnet'e Kaydet"}
                  </button>
                </form>
              </div>
            )}

            {/* TAB 3: MERCHANT WIN-WIN LEADERBOARD & ON-CHAIN ACTIVITY FEED */}
            {activeTab === "analytics" && (
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Merchant Earnings Table */}
                <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0b0e1a] p-5 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-emerald-400" />
                    <h3 className="text-sm font-bold text-white">
                      Esnaf Gelir & Müşteri Kazanım Tablosu (On-Chain)
                    </h3>
                  </div>

                  {merchants.length === 0 ? (
                    <p className="text-xs text-zinc-400">Henüz kayıtlı esnaf yok.</p>
                  ) : (
                    <div className="space-y-3">
                      {merchants.map((m) => (
                        <div
                          key={m.id.toString()}
                          className="rounded-xl border border-white/10 bg-black/35 p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold text-white">
                                {m.name}{" "}
                                <span className="text-xs font-normal text-zinc-400">
                                  ({m.category})
                                </span>
                              </p>
                              <p className="font-mono text-[11px] text-zinc-500">
                                Kasa Cüzdanı: {shortAddr(m.wallet)}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-mono text-sm font-bold text-emerald-300">
                                {formatMon(m.directRevenueEarned + m.bonusRevenueEarned)} MON
                              </p>
                              <p className="text-[10px] text-zinc-400">
                                Toplam Net Kazanç
                              </p>
                            </div>
                          </div>

                          <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-white/10 pt-2 text-center text-[11px]">
                            <div>
                              <span className="text-zinc-400">Toplam Satış: </span>
                              <strong className="text-white">
                                {m.totalSalesCount.toString()}
                              </strong>
                            </div>
                            <div>
                              <span className="text-zinc-400">Ağdan Gelen: </span>
                              <strong className="text-emerald-300">
                                {m.loopTrafficCount.toString()} müşteri
                              </strong>
                            </div>
                            <div>
                              <span className="text-zinc-400">Tur Bonusu: </span>
                              <strong className="font-mono text-amber-300">
                                +{formatMon(m.bonusRevenueEarned)} MON
                              </strong>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live On-Chain Activity Stream */}
                <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0b0e1a] p-5 lg:col-span-5">
                  <h3 className="text-sm font-bold text-white">
                    Canlı Zincir Üstü Döngü Akışı
                  </h3>
                  {activities.length === 0 ? (
                    <p className="text-xs text-zinc-400">
                      Henüz işlem yapılmadı. İlk harcamayla birlikte gerçek Monad Testnet kayıtları burada listelenir.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {activities.map((act) => {
                        const m = merchantMap[act.merchantId.toString()];
                        return (
                          <div
                            key={act.id.toString()}
                            className="rounded-xl border border-white/10 bg-black/35 p-3 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-white">
                                #{act.id.toString()} • {m?.name || `Esnaf #${act.merchantId.toString()}`}
                              </span>
                              <span className="font-mono text-[11px] text-zinc-400">
                                {shortAddr(act.customer)}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-zinc-300">
                              Ödenen: <strong>{formatMon(act.cashPaid)} MON</strong>
                              {act.creditUsed > BigInt(0) && (
                                <span className="text-emerald-300">
                                  {" "}
                                  (-{formatMon(act.creditUsed)} MON Kredi İndirimi)
                                </span>
                              )}
                            </p>
                            {act.jackpotPaid > BigInt(0) && (
                              <p className="mt-1 rounded bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-300">
                                🎉 3/3 Tam Tur Tamamlandı! +{formatMon(act.jackpotPaid)} MON Cashback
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
