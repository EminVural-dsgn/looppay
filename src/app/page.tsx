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
import { QRCodeSVG } from "qrcode.react";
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
  Flame,
  Gift,
  Lock,
  PlusCircle,
  Receipt,
  RefreshCw,
  Repeat,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingUp,
  Utensils,
  Wallet,
  Wifi,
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

type ActiveTab = "pos" | "network" | "analytics";
type AiMode = "next" | "budget" | "merchant" | "custom";

const STORAGE_CONTRACT_KEY = "looppay_contract_address_v2";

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

  // Live 100% On-Chain State (Zero Mock Data)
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
  const [isLoadingChain, setIsLoadingChain] = useState<boolean>(false);

  // Bootstrap trio base price
  const [bootstrapPriceMon, setBootstrapPriceMon] = useState<string>("0.2");

  // POS receipt & revert proof
  const [lastReceipt, setLastReceipt] = useState<DigitalReceipt | null>(null);
  const [sameShopRevertProof, setSameShopRevertProof] = useState<{
    merchantId: string;
    merchantName: string;
    reason: string;
  } | null>(null);

  // LoopAI Concierge state
  const [aiMode, setAiMode] = useState<AiMode>("next");
  const [aiCustomPrompt, setAiCustomPrompt] = useState<string>("");
  const [aiSubmittedPrompt, setAiSubmittedPrompt] = useState<string>("");

  // Gift credit & register merchant forms
  const [friendAddress, setFriendAddress] = useState<string>(
    "0x45C010c6CeCA359397c543FA60fe3d7596Ad3e07"
  );
  const [newMName, setNewMName] = useState<string>("Kayseri Kitap & Plak Kafe");
  const [newMCat, setNewMCat] = useState<string>("Kitapçı");
  const [newMItem, setNewMItem] = useState<string>("Seçili Kitap & Kahve Paketi");
  const [newMPrice, setNewMPrice] = useState<string>("0.2");
  const [newMContribPct, setNewMContribPct] = useState<string>("25");

  // Feedback & stage indicator
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [txStage, setTxStage] = useState<"idle" | "wallet" | "chain">("idle");
  const [feedback, setFeedback] = useState<TxFeedback | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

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
      // ignore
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
            args: [BigInt(10)],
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
          !parsedMerchants.some((m) => m.id.toString() === selectedMerchantId)
        ) {
          setSelectedMerchantId(parsedMerchants[0].id.toString());
        }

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
          title: "Monad Testnet bağlantı uyarısı",
          detail: extractRevertReason(err),
        });
      } finally {
        setIsLoadingChain(false);
      }
    },
    [account, contractAddress, refreshWalletInfo, selectedMerchantId]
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

  // Zero-delay wallet client: preserves Chrome user gesture so MetaMask pops open in 50ms!
  const getFastWalletClient = async (): Promise<{
    client: ReturnType<typeof createWalletClient>;
    signer: Address;
  }> => {
    if (!window.ethereum) {
      throw new Error("MetaMask bulunamadı.");
    }
    let signer = account;
    if (!signer) {
      await ensureMonadTestnet(window.ethereum);
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as string[];
      if (!accounts || accounts.length === 0 || !isAddress(accounts[0])) {
        throw new Error("Önce sağ üstten MetaMask cüzdanınızı bağlayın.");
      }
      signer = accounts[0] as Address;
      setAccount(signer);
      setChainId(monadTestnet.id);
    } else if (chainId !== null && chainId !== monadTestnet.id) {
      await ensureMonadTestnet(window.ethereum);
      setChainId(monadTestnet.id);
    }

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
      const { client, signer } = await getFastWalletClient();

      setFeedback({
        type: "info",
        title: "MetaMask Onayı Bekleniyor...",
        detail: "Açılan MetaMask penceresinde Onayla'ya basın (pencere görünmüyorsa sağ üstteki tilki ikonuna tıklayın).",
      });

      const hash = await client.deployContract({
        abi: LOOP_PAY_ABI,
        bytecode: LOOP_PAY_BYTECODE,
        account: signer,
        chain: monadTestnet,
      });

      setTxStage("chain");
      const t0 = performance.now();
      const receipt = await publicClient.waitForTransactionReceipt({
        hash,
        pollingInterval: 400,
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

      setFeedback({
        type: "success",
        title: "LoopPay Kontratı Canlıya Alındı!",
        detail: `Kontrat: ${deployedAddr} (${elapsed} ms).`,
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
      setTxStage("idle");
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

  // Direct MetaMask write — zero pre-RPC hang!
  const handleBootstrapTrio = async () => {
    if (!contractAddress) return;
    try {
      setBusyAction("bootstrap");
      setTxStage("wallet");
      const { client, signer } = await getFastWalletClient();
      const baseWei = parseEther(bootstrapPriceMon.trim() || "0.2");
      const secondWallet: Address = isAddress(friendAddress)
        ? (friendAddress as Address)
        : signer;

      setFeedback({
        type: "info",
        title: "MetaMask Onayı Bekleniyor...",
        detail:
          "3'lü esnaf ağını (Kahveci + Sinema + Restoran) kaydetmek için MetaMask penceresini onaylayın.",
      });

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "bootstrapKayseriTrio",
        args: [signer, secondWallet, signer, baseWei],
        account: signer,
        chain: monadTestnet,
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setSelectedMerchantId("1");
      setFeedback({
        type: "success",
        title: "3'lü Esnaf Koalisyonu Monad Testnet'te Başlatıldı!",
        detail: `☕ Kayseri Kahve Evi, 🎬 Erciyes Sinema ve 🍔 Meydan Gurme Restoran POS terminali hazır (${elapsed} ms).`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Koalisyon başlatma işlemi tamamlanamadı",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  // Test Same-Shop Credit Lock via On-Chain Contract Revert (instant proof!)
  const handleTestSameShopRule = async (m: OnChainMerchant) => {
    if (!contractAddress || !account) {
      await connectWallet();
      return;
    }
    try {
      setBusyAction(`rule-${m.id.toString()}`);
      await publicClient.simulateContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "payAtMerchant",
        args: [m.id, true],
        value: m.itemPrice,
        account,
      });
    } catch (err) {
      const reason = extractRevertReason(err);
      setSameShopRevertProof({
        merchantId: m.id.toString(),
        merchantName: m.name,
        reason,
      });
      setFeedback({
        type: "error",
        title: "AKILLI KONTRAT AYNI DÜKKÂN KULLANIMINI ENGELLEDİ (REVERT)",
        detail: reason,
      });
    } finally {
      setBusyAction(null);
    }
  };

  // Direct POS Payment via MetaMask
  const handlePosCheckout = async (m: OnChainMerchant, useCredit: boolean) => {
    if (!contractAddress) return;
    try {
      setBusyAction(`pay-${m.id.toString()}`);
      setTxStage("wallet");
      const { client, signer } = await getFastWalletClient();

      let discount = BigInt(0);
      if (
        useCredit &&
        customer.creditBalance > BigInt(0) &&
        customer.lastCreditMerchantId !== m.id
      ) {
        const maxRedeem = m.itemPrice / BigInt(2);
        discount =
          customer.creditBalance > maxRedeem ? maxRedeem : customer.creditBalance;
      }
      const payableCash = m.itemPrice - discount;

      const visitedIds = customer.currentLoopMerchants
        .slice(0, Number(customer.currentLoopCount))
        .map((x) => x.toString());
      const willCompleteFullLoop =
        Number(customer.currentLoopCount) === 2 &&
        !visitedIds.includes(m.id.toString());

      setFeedback({
        type: "info",
        title: `POS Kasası (${m.name}) — MetaMask Onayı Bekleniyor`,
        detail: `Ödenecek tutar: ${formatMon(payableCash)} MON. Lütfen MetaMask penceresinde Onayla'ya tıklayın.`,
      });

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "payAtMerchant",
        args: [m.id, useCredit],
        value: payableCash,
        account: signer,
        chain: monadTestnet,
      });

      setTxStage("chain");
      setSameShopRevertProof(null);
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);

      const poolContrib = (m.itemPrice * m.poolContributionBps) / BigInt(10000);
      const mintedCredit = (poolContrib * BigInt(7000)) / BigInt(10000);

      setLastReceipt({
        merchantName: m.name,
        category: m.category,
        menuItem: m.menuItem,
        paidMon: formatMon(payableCash),
        savedMon: formatMon(discount),
        mintedCreditMon: formatMon(mintedCredit),
        completedFullLoop: willCompleteFullLoop,
        latencyMs: elapsed,
        txHash: hash,
      });

      if (willCompleteFullLoop) {
        setFeedback({
          type: "success",
          title: `🎉 3/3 TAM TUR JACKPOT! (${m.name})`,
          detail: `Kasada ${formatMon(payableCash)} MON ödendi. Ortak Ödül Havuzundan cüzdanınıza otomatik MON Nakit Cashback ve 3 esnafa hız bonusu gönderildi! (${elapsed} ms)`,
          txHash: hash,
          latencyMs: elapsed,
        });
      } else {
        setFeedback({
          type: "success",
          title: `POS Ödemesi Onaylandı — +${formatMon(mintedCredit)} MON LoopKredi Basıldı!`,
          detail: `${m.name} kasasına ödeme geçti (${elapsed} ms). Şimdi sıradaki esnafta indirimli kullanabilirsiniz!`,
          txHash: hash,
          latencyMs: elapsed,
        });
      }

      await fetchChainState(contractAddress, signer);

      // Auto-advance POS selection to the next unvisited shop for effortless UX?
      // Wait: keep current shop if user wants to test "Same-Shop Revert" right on Stop 1,
      // or let them click the glowing green next stop! Keeping Stop 1 selected when they have 0 previous cross-visits lets them test Same-Shop Revert in 1 click!
    } catch (err) {
      setFeedback({
        type: "error",
        title: "POS Ödemesi Tamamlanamadı",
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
        title: "Geçersiz cüzdan adresi",
        detail: "Lütfen 0x ile başlayan geçerli bir Monad Testnet adresi girin.",
      });
      return;
    }
    if (customer.creditBalance <= BigInt(0)) return;

    try {
      setBusyAction("gift");
      setTxStage("wallet");
      const { client, signer } = await getFastWalletClient();
      const amount = customer.creditBalance;

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "giftCredit",
        args: [target as Address, amount],
        account: signer,
        chain: monadTestnet,
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setFeedback({
        type: "success",
        title: "LoopKredi Arkadaşına Işınlandı!",
        detail: `${formatMon(amount)} MON indirim kredisi ${shortAddr(target)} adresine aktarıldı (${elapsed} ms).`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Kredi transferi başarısız",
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
      const { client, signer } = await getFastWalletClient();

      const priceWei = parseEther(newMPrice.trim() || "0.2");
      const contribBps = BigInt(Math.round(parseFloat(newMContribPct || "25") * 100));

      const hash = await client.writeContract({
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
        chain: monadTestnet,
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      setFeedback({
        type: "success",
        title: `"${newMName}" Koalisyon POS Ağına Katıldı!`,
        detail: `Yeni işletme zincire kaydedildi (${elapsed} ms).`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
      setActiveTab("pos");
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Esnaf kaydı tamamlanamadı",
        detail: extractRevertReason(err),
      });
    } finally {
      setBusyAction(null);
      setTxStage("idle");
    }
  };

  // Dynamic Happy-Hour Multiplier: merchant boosts pool contribution (e.g. 25% -> 40%) when shop is quiet
  const handleToggleHappyHour = async (m: OnChainMerchant) => {
    if (!contractAddress) return;
    const isCurrentlyBoosted = Number(m.poolContributionBps) >= 3500;
    const targetBps = isCurrentlyBoosted ? BigInt(2500) : BigInt(4000); // 40% Happy-Hour vs 25% Normal

    try {
      setBusyAction(`hh-${m.id.toString()}`);
      setTxStage("wallet");
      const { client, signer } = await getFastWalletClient();

      setFeedback({
        type: "info",
        title: `${m.name} — Happy-Hour Oranı Güncelleniyor`,
        detail: `Havuz katkı oranı %${(Number(targetBps) / 100).toFixed(
          0
        )} olarak ayarlanıyor. MetaMask'tan onaylayın.`,
      });

      const hash = await client.writeContract({
        address: contractAddress,
        abi: LOOP_PAY_ABI,
        functionName: "updateMerchantPoolRate",
        args: [m.id, targetBps],
        account: signer,
        chain: monadTestnet,
      });

      setTxStage("chain");
      const t0 = performance.now();
      await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 400 });
      const elapsed = Math.round(performance.now() - t0);

      setLastLatencyMs(elapsed);
      const newCreditPreview =
        (((m.itemPrice * targetBps) / BigInt(10000)) * BigInt(7000)) / BigInt(10000);

      setFeedback({
        type: "success",
        title: isCurrentlyBoosted
          ? `${m.name} Normal Orana (%25) Döndü`
          : `🔥 ${m.name} HAPPY-HOUR Başlattı (%40 Havuz • +${formatMon(
              newCreditPreview
            )} MON Kredi)!`,
        detail: isCurrentlyBoosted
          ? `Havuz oranı standart %25 seviyesine çekildi (${elapsed} ms).`
          : `Boş saat mıknatısı aktif! LoopAI artık müşterileri +%60 daha yüksek LoopKredi veren ${m.name} kasasına yönlendiriyor (${elapsed} ms).`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
      if (!isCurrentlyBoosted) {
        setSelectedMerchantId(m.id.toString());
        setAiMode("next");
      }
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Happy-Hour güncellemesi başarısız",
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

  // LoopAI Smart Route & Yield Optimizer (computed 100% from real on-chain state!)
  const aiInsight = useMemo(() => {
    if (merchants.length === 0) {
      return {
        headline: "LoopAI Hazır — Önce 3'lü Esnaf Ağını Başlatın",
        body: "Koalisyon esnafları zincire kaydedildiği anda cüzdan bakiyenize, aktif LoopKredinize ve tur ilerlemenize göre gerçek zamanlı optimum harcama rotası hesaplanır.",
        recommendedMerchant: null as OnChainMerchant | null,
      };
    }

    // Sort eligible merchants by highest LoopCredit yield so Happy-Hour shops magnetize customers!
    const creditYieldOf = (m: OnChainMerchant) =>
      (m.itemPrice * m.poolContributionBps * BigInt(7000)) / BigInt(100000000);

    const eligibleUnvisitedList = merchants
      .filter(
        (m) =>
          !visitedSet.has(m.id.toString()) &&
          (customer.creditBalance === BigInt(0) || customer.lastCreditMerchantId !== m.id)
      )
      .sort((a, b) => (creditYieldOf(b) > creditYieldOf(a) ? 1 : -1));

    const eligibleAnyList = merchants
      .filter((m) => customer.lastCreditMerchantId !== m.id)
      .sort((a, b) => (creditYieldOf(b) > creditYieldOf(a) ? 1 : -1));

    const unvisitedEligible = eligibleUnvisitedList[0];
    const anyEligible = unvisitedEligible || eligibleAnyList[0] || merchants[0];
    const isRecommendedHappyHour = Number(anyEligible.poolContributionBps) >= 3500;
    const recCreditWei = creditYieldOf(anyEligible);

    const step = Number(customer.currentLoopCount);

    if (aiMode === "custom" && aiSubmittedPrompt.trim()) {
      const q = aiSubmittedPrompt.toLowerCase();
      if (q.includes("esnaf") || q.includes("reklam") || q.includes("komisyon")) {
        return {
          headline: "LoopAI Esnaf Verimlilik Analizi",
          body: `Geleneksel yemek/kupon platformları %30-35 komisyon keserken, LoopPay'de esnaf kasasına anında %75 net ödeme gider. Kalan %25 ise yabancı reklam devlerine gitmek yerine ağdaki tamamlayıcı esnaftan garantili müşteri (${protocolStats.totalCrossMerchantVisits.toString()} çapraz ziyaret) ve 3/3 Tam Tur hız bonusu olarak geri döner.`,
          recommendedMerchant: anyEligible,
        };
      }
      return {
        headline: `LoopAI Kişisel Rota Yanıtı ("${aiSubmittedPrompt}")`,
        body:
          customer.creditBalance > BigInt(0)
            ? `Cüzdanınızda ${creditOriginMerchant?.name || "önceki duraktan"} gelen ${formatMon(
                customer.creditBalance
              )} MON aktif kredi var. Şimdi ${anyEligible.name} (${
                anyEligible.category
              }) kasasında ödeme yaparsanız anında -${formatMon(
                customer.creditBalance
              )} MON indirim alır ve tur ilerlemenizi ${Math.min(
                step + 1,
                3
              )}/3 seviyesine taşırsınız!`
            : `Önerilen başlangıç noktası: ${anyEligible.name}. İlk ${formatMon(
                anyEligible.itemPrice
              )} MON harcamanız anında sonraki duraklar için LoopKredi üretecek ve 3/3 Tam Tur Nakit Cashback sayacınızı (1/3) başlatacak.`,
        recommendedMerchant: anyEligible,
      };
    }

    if (aiMode === "budget") {
      const p = merchants[0].itemPrice;
      const contrib = (p * merchants[0].poolContributionBps) / BigInt(10000);
      const cred = (contrib * BigInt(7000)) / BigInt(10000);
      const jackPiece = contrib - cred;
      const totalJack = (jackPiece * BigInt(3) * BigInt(6)) / BigInt(9);
      const netOut = p + (p - cred) + (p - cred) - totalJack;

      return {
        headline: "LoopAI 3-Duraklı Maksimum Kazanç Simülasyonu (Gerçek Zincir Matematiği)",
        body: `Normalde 3 işletmede toplam ${formatMon(
          p * BigInt(3)
        )} MON ödeyecekken; LoopPay rotasıyla 2. ve 3. durakta toplam ${formatMon(
          cred * BigInt(2)
        )} MON kasa indirimi + 3. durak sonunda ~${formatMon(
          totalJack
        )} MON anlık nakit iade alırsınız (Net maliyet ~${formatMon(
          netOut
        )} MON + cüzdanınızda yarına hazır +${formatMon(cred)} MON kredi kalır!).`,
        recommendedMerchant: anyEligible,
      };
    }

    if (aiMode === "merchant") {
      return {
        headline: "LoopAI Koalisyon Likidite Raporu",
        body: `Şu an ağda ${merchants.length} tamamlayıcı işletme bağlı ve toplam ${formatMon(
          protocolStats.totalVolumeSettled
        )} MON ciro döndü. Akıllı kontrat aynı dükkânda üst üste kredi kullanımını kilitlediği için üretilen her LoopKredi zorunlu olarak komşu esnafa yeni müşteri trafiği taşır.`,
        recommendedMerchant: anyEligible,
      };
    }

    // Default: "next" — Real-time Next Best Action (prioritizes Happy-Hour!)
    if (customer.creditBalance === BigInt(0)) {
      return {
        headline: isRecommendedHappyHour
          ? `🔥 LoopAI Happy-Hour Yakaladı: Döngüyü ${anyEligible.name} ile Başlatın!`
          : `LoopAI Önerisi: Döngüyü ${anyEligible.name} ile Başlatın (Durak 1/3)`,
        body: isRecommendedHappyHour
          ? `${anyEligible.name} şu an boş koltuklarını/masalarını doldurmak için Happy-Hour (%${(
              Number(anyEligible.poolContributionBps) / 100
            ).toFixed(0)} havuz) başlattı! Buradan başlarsanız tek seferde +${formatMon(
              recCreditWei
            )} MON yüksek LoopKredi kazanırsınız.`
          : `Şu an aktif LoopKrediniz yok. ${anyEligible.name} POS terminalinde ilk ödemenizi yaptığınız salisede diğer dükkânlarda geçerli +${formatMon(
              recCreditWei
            )} MON indirim krediniz basılacak.`,
        recommendedMerchant: anyEligible,
      };
    }

    if (step === 2 && !visitedSet.has(anyEligible.id.toString())) {
      return {
        headline: `🏆 LoopAI Kritik Fırsat: ${anyEligible.name} 3/3 Jackpot'u Tetikliyor!`,
        body: `2 farklı durağı tamamladınız! Şimdi ${anyEligible.name} kasasında hem ${formatMon(
          customer.creditBalance
        )} MON kredi indirimi alacak hem de 3/3 Tam Tur Ödül Havuzundan cüzdanınıza otomatik MON Nakit Cashback + yeni +${formatMon(
          recCreditWei
        )} MON kredi kazanacaksınız!`,
        recommendedMerchant: anyEligible,
      };
    }

    return {
      headline: isRecommendedHappyHour
        ? `🔥 LoopAI Happy-Hour Mıknatısı: ${anyEligible.name} +%60 Daha Fazla Kredi Veriyor!`
        : `LoopAI Optimum Sonraki Durak: ${anyEligible.name} (${anyEligible.category})`,
      body: isRecommendedHappyHour
        ? `${anyEligible.name} şu an sakin saatinde olduğu için kredi havuzunu %${(
            Number(anyEligible.poolContributionBps) / 100
          ).toFixed(0)}'a yükseltti! Mevcut ${formatMon(
            customer.creditBalance
          )} MON indiriminizi burada kullanıp bir sonraki durak için tam +${formatMon(
            recCreditWei
          )} MON yüksek LoopKredi kazanın!`
        : `${creditOriginMerchant?.name || "Önceki esnaftan"} kazandığınız ${formatMon(
            customer.creditBalance
          )} MON kredi burada aktif! ${anyEligible.name} kasasında etiket fiyatından otomatik düşülecek ve sonraki esnaf için +${formatMon(
            recCreditWei
          )} MON yeni kredi basılacak.`,
      recommendedMerchant: anyEligible,
    };
  }, [
    aiMode,
    aiSubmittedPrompt,
    creditOriginMerchant,
    customer,
    merchants,
    protocolStats,
    visitedSet,
  ]);

  const getCategoryIcon = (cat: string, className = "h-5 w-5") => {
    const lower = cat.toLowerCase();
    if (lower.includes("kahve")) return <Coffee className={`${className} text-amber-300`} />;
    if (lower.includes("sinema") || lower.includes("film"))
      return <Film className={`${className} text-[#b9adff]`} />;
    if (lower.includes("restoran") || lower.includes("yemek") || lower.includes("burger"))
      return <Utensils className={`${className} text-emerald-300`} />;
    return <Store className={`${className} text-sky-300`} />;
  };

  const isWrongChain = chainId !== null && chainId !== monadTestnet.id;

  // Compute live POS checkout breakdown for the selected merchant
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
    <div className="relative min-h-screen overflow-x-hidden pb-20 text-zinc-100">
      {/* Ambient Background Glow Orbs */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="animate-ambient absolute -top-28 left-[12%] h-80 w-80 rounded-full bg-[#836EF9]/15 blur-[110px]" />
        <div className="animate-ambient absolute top-32 right-[10%] h-72 w-72 rounded-full bg-emerald-500/10 blur-[110px]" />
      </div>

      {/* Top Glass Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#06070c]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#836EF9] via-indigo-500 to-emerald-400 shadow-lg shadow-[#836EF9]/30">
              <Repeat className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold tracking-tight text-white">
                  LoopPay
                </span>
                <span className="rounded-full border border-[#836EF9]/40 bg-[#836EF9]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#cfc7ff]">
                  Monad POS • 10143
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                AI Destekli Esnaf Ortak Likidite & Bumerang Ödeme Ağı
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {contractAddress && (
              <div className="flex items-center">
                <a
                  href={`${MONAD_EXPLORER_URL}/address/${contractAddress}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 rounded-l-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 transition hover:border-[#836EF9]/50 hover:text-white"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="font-mono">{shortAddr(contractAddress)}</span>
                  <ExternalLink className="h-3 w-3 opacity-70" />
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
                  className="flex items-center gap-1 rounded-r-xl border border-l-0 border-white/10 bg-white/[0.08] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#836EF9]"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {contractAddress && (
              <button
                onClick={() => fetchChainState()}
                disabled={isLoadingChain}
                className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingChain ? "animate-spin text-[#836EF9]" : ""}`}
                />
                <span>Senkronize</span>
              </button>
            )}

            {account ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#836EF9]/40 bg-[#836EF9]/15 px-3.5 py-1.5 text-xs">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono font-semibold text-white">
                  {shortAddr(account)}
                </span>
                <span className="rounded-lg bg-black/45 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  {formatMon(walletBalance, 3)} MON
                </span>
              </div>
            ) : (
              <button
                onClick={connectWallet}
                disabled={busyAction === "connect"}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#836EF9] to-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-[#836EF9]/30 transition hover:brightness-110 disabled:opacity-60"
              >
                <Wallet className="h-4 w-4" />
                <span>{busyAction === "connect" ? "Bağlanıyor..." : "Cüzdan Bağla"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl space-y-6 px-4 pt-6">
        {/* Wrong Network Alert */}
        {isWrongChain && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
              <span>
                MetaMask farklı bir ağda. İşlem yapmak için{" "}
                <strong>Monad Testnet (10143)</strong> ağına geçin.
              </span>
            </div>
            <button
              onClick={connectWallet}
              className="rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-bold text-black hover:bg-amber-400"
            >
              Monad Testnet&apos;e Geç
            </button>
          </div>
        )}

        {/* Live Status / Latency Banner */}
        {feedback && (
          <div
            className={`animate-receipt rounded-2xl border p-4 shadow-xl ${
              feedback.type === "success"
                ? "border-emerald-500/45 bg-emerald-950/50 text-emerald-100"
                : feedback.type === "error"
                ? "border-rose-500/50 bg-rose-950/55 text-rose-100"
                : "border-[#836EF9]/45 bg-[#161432]/90 text-indigo-100"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                {feedback.type === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                ) : feedback.type === "error" ? (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                ) : (
                  <Zap className="mt-0.5 h-5 w-5 shrink-0 animate-pulse text-[#b9adff]" />
                )}
                <div>
                  <p className="text-sm font-bold">{feedback.title}</p>
                  <p className="mt-0.5 text-xs opacity-90">{feedback.detail}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {feedback.latencyMs !== undefined && (
                  <span className="rounded-xl border border-emerald-400/35 bg-black/45 px-3 py-1 font-mono text-xs font-bold text-emerald-300">
                    ⚡ {feedback.latencyMs} ms
                  </span>
                )}
                {feedback.txHash && (
                  <a
                    href={`${MONAD_EXPLORER_URL}/tx/${feedback.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-xl border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white transition hover:bg-white/20"
                  >
                    <span>Monadscan</span>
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

        {/* Animated Coalition Circuit Banner */}
        <section className="bento-surface relative overflow-hidden rounded-3xl p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
            <div className="max-w-lg space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Harcadığın Para Yanmaz, Esnaf Ağında Bumerang Gibi Döner</span>
              </div>
              <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                Kahvecide Öde → Sinemada İndirimli Kullan → Restoranda Nakit Ödül Kazan
              </h1>
              <p className="text-xs leading-relaxed text-zinc-400">
                Birbirine güvenmek zorunda olmayan yerel işletmeler aracıya %30 komisyon vermek yerine Monad üzerinde tek bir akıllı kontrat kasasında birleşir. Aynı dükkânda kredi kullanımı zincirde kilitlidir; her harcama komşu esnafa gerçek müşteri taşır.
              </p>
            </div>

            {/* Live Animated SVG Circuit Nodes */}
            <div className="relative flex items-center justify-between gap-1 rounded-2xl border border-white/[0.08] bg-black/40 px-4 py-3.5 sm:gap-2">
              {/* Animated SVG Beam Behind Nodes */}
              <svg
                className="pointer-events-none absolute inset-x-8 top-1/2 h-2 -translate-y-1/2 overflow-visible"
                width="85%"
                height="8"
              >
                <line
                  x1="0%"
                  y1="4"
                  x2="100%"
                  y2="4"
                  stroke="rgba(131,110,249,0.22)"
                  strokeWidth="2"
                />
                <line
                  x1="0%"
                  y1="4"
                  x2="100%"
                  y2="4"
                  stroke="#34d399"
                  strokeWidth="2.5"
                  className="animate-flow-beam"
                />
              </svg>

              {[
                { label: "1. Kahveci", sub: "Kredi Üret", icon: Coffee, idx: 0 },
                { label: "2. Sinema", sub: "İndirim Al", icon: Film, idx: 1 },
                { label: "3. Restoran", sub: "Tamamla", icon: Utensils, idx: 2 },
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
                    className={`relative z-10 flex min-w-[86px] flex-col items-center rounded-2xl border px-3 py-2.5 text-center transition hover:-translate-y-0.5 ${
                      done
                        ? "border-emerald-400/60 bg-emerald-950/90 text-emerald-200"
                        : isNext
                        ? "pulse-emerald border-[#836EF9] bg-[#161336] text-white"
                        : "border-white/10 bg-[#0d101c] text-zinc-400"
                    }`}
                  >
                    <IconComp className="mb-1 h-4 w-4" />
                    <span className="text-[11px] font-bold">{node.label}</span>
                    <span className="text-[9px] opacity-80">
                      {done ? "✓ Gidildi" : node.sub}
                    </span>
                  </button>
                );
              })}

              <div
                className={`relative z-10 flex min-w-[82px] flex-col items-center rounded-2xl border px-3 py-2.5 text-center ${
                  Number(customer.currentLoopCount) === 2
                    ? "pulse-gold border-amber-400 bg-amber-950/90 text-amber-200"
                    : "border-amber-500/30 bg-[#17130c] text-amber-300/90"
                }`}
              >
                <Award className="mb-1 h-4 w-4 text-amber-300" />
                <span className="text-[11px] font-extrabold">Jackpot</span>
                <span className="font-mono text-[9px]">
                  {customer.completedLoops.toString()}x Kazanıldı
                </span>
              </div>
            </div>
          </div>

          {/* 4 Compact Live Metrics */}
          {contractAddress && (
            <div className="mt-5 grid grid-cols-2 gap-2.5 border-t border-white/[0.07] pt-4 sm:grid-cols-4">
              <div className="rounded-xl bg-white/[0.03] px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  Cüzdanındaki LoopKredi
                </p>
                <p className="mt-0.5 font-mono text-base font-extrabold text-emerald-300">
                  {formatMon(customer.creditBalance)} MON
                </p>
              </div>

              <div className="rounded-xl bg-white/[0.03] px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                   Senin Toplam Kazancın
                </p>
                <p className="mt-0.5 font-mono text-base font-extrabold text-amber-300">
                  +{formatMon(customer.totalDiscountSaved + customer.totalCashbackEarned)}{" "}
                  MON
                </p>
              </div>

              <div className="rounded-xl bg-white/[0.03] px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  Toplam Esnaf Cirosu
                </p>
                <p className="mt-0.5 font-mono text-base font-extrabold text-white">
                  {formatMon(protocolStats.totalVolumeSettled)} MON
                </p>
              </div>

              <div className="rounded-xl bg-white/[0.03] px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  Monad Onay Hızı
                </p>
                <p className="mt-0.5 font-mono text-base font-extrabold text-[#c4baff]">
                  {lastLatencyMs !== null ? `⚡ ${lastLatencyMs} ms` : "Canlı • <1 sn"}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Contract Setup Card (only if not set) */}
        {!contractAddress && (
          <section className="bento-surface rounded-3xl p-6">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <h2 className="text-lg font-bold text-white">
                  LoopPay Kontratını Bağlayın veya Yükleyin
                </h2>
                <p className="text-xs text-zinc-400">
                  Monad Testnet üzerinde canlı kontrat ile sıfır sahte veri modunda çalışır.
                </p>
              </div>
              <button
                onClick={handleDeployContract}
                disabled={isDeploying}
                className="flex items-center gap-2 rounded-xl bg-[#836EF9] px-5 py-2.5 text-xs font-bold text-white shadow-lg"
              >
                <Flame className="h-4 w-4" />
                <span>
                  {isDeploying ? "Yükleniyor..." : "Yeni Kontrat Deploy Et"}
                </span>
              </button>
            </div>
            <div className="mt-4 flex gap-2">
              <input
                type="text"
                value={manualAddressInput}
                onChange={(e) => setManualAddressInput(e.target.value)}
                placeholder="0x..."
                className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-2 font-mono text-xs text-white"
              />
              <button
                onClick={handleAttachExistingContract}
                className="rounded-xl bg-white/10 px-4 py-2 text-xs font-bold text-white"
              >
                Bağla
              </button>
            </div>
          </section>
        )}

        {contractAddress && (
          <>
            {/* Navigation Pill Bar */}
            <div className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.08] bg-[#0b0d17] p-1.5">
              <button
                onClick={() => setActiveTab("pos")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "pos"
                    ? "bg-gradient-to-r from-[#836EF9] to-indigo-600 text-white shadow-lg shadow-[#836EF9]/25"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <CreditCard className="h-4 w-4" />
                <span>1. Klasik POS Kasası & LoopAI Rota</span>
              </button>

              <button
                onClick={() => setActiveTab("network")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "network"
                    ? "bg-gradient-to-r from-[#836EF9] to-indigo-600 text-white shadow-lg shadow-[#836EF9]/25"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Gift className="h-4 w-4" />
                <span>2. Arkadaşına Kredi Pasla & Yeni Esnaf Ekle</span>
              </button>

              <button
                onClick={() => setActiveTab("analytics")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "analytics"
                    ? "bg-gradient-to-r from-[#836EF9] to-indigo-600 text-white shadow-lg shadow-[#836EF9]/25"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>3. Esnaf Kasaları & Canlı Zincir Akışı</span>
              </button>
            </div>

            {/* TAB 1: SPLIT VIEW — LEFT (SHOPS + LOOPAI) | RIGHT (CLASSIC POS TERMINAL) */}
            {activeTab === "pos" && (
              <>
                {merchants.length === 0 ? (
                  <div className="bento-surface rounded-3xl p-8 text-center">
                    <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#836EF9]/20">
                      <Store className="h-7 w-7 text-[#b9adff]" />
                    </div>
                    <h2 className="text-xl font-extrabold text-white">
                      3&apos;lü Yerel Esnaf Ağı Henüz Başlatılmadı
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-400">
                      Sıfır sahte veri! Aşağıdaki butona basıp MetaMask&apos;ta onayladığınızda{" "}
                      <strong>☕ Kayseri Kahve Evi</strong>,{" "}
                      <strong>🎬 Erciyes Sinema</strong> ve{" "}
                      <strong>🍔 Meydan Gurme Restoran</strong> tek işlemle Monad Testnet&apos;e kaydedilir ve POS terminali açılır.
                    </p>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-black/50 px-3.5 py-2.5 text-xs">
                        <span className="text-zinc-400">Menü Fiyatı (MON):</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.02"
                          value={bootstrapPriceMon}
                          onChange={(e) => setBootstrapPriceMon(e.target.value)}
                          className="w-20 rounded-lg bg-white/10 px-2 py-1 font-mono font-bold text-white focus:outline-none"
                        />
                      </div>

                      <button
                        onClick={handleBootstrapTrio}
                        disabled={busyAction === "bootstrap"}
                        className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#836EF9] to-indigo-600 px-6 py-3 text-xs font-extrabold text-white shadow-xl shadow-[#836EF9]/30 transition hover:brightness-110 disabled:opacity-60"
                      >
                        <PlusCircle className="h-4 w-4" />
                        <span>
                          {busyAction === "bootstrap"
                            ? txStage === "wallet"
                              ? "🦊 MetaMask Onayı Bekleniyor..."
                              : "⚡ Monad'a Yazılıyor..."
                            : "Kahveci + Sinema + Restoran Üçlüsünü Başlat"}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-6 lg:grid-cols-12">
                    {/* LEFT 7 COLS: Merchant Selector Cards + LoopAI Assistant */}
                    <div className="space-y-5 lg:col-span-7">
                      <div>
                        <div className="mb-2.5 flex items-center justify-between">
                          <h2 className="text-sm font-extrabold uppercase tracking-wider text-zinc-300">
                            1. Alışveriş Yapacağın Esnafı Seç
                          </h2>
                          <span className="text-[11px] text-zinc-400">
                            Seçilen dükkân sağdaki POS kasasına yüklenir →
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
                                className={`group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition duration-200 hover:-translate-y-0.5 ${
                                  isSelected
                                    ? "border-[#836EF9] bg-gradient-to-b from-[#836EF9]/20 to-[#0e1120] ring-2 ring-[#836EF9]/50"
                                    : isJackpotStop
                                    ? "border-amber-400/50 bg-amber-500/[0.07] hover:border-amber-400"
                                    : isDiscountReady
                                    ? "border-emerald-500/40 bg-emerald-500/[0.05] hover:border-emerald-400"
                                    : "border-white/10 bg-[#0d101c] hover:border-white/25"
                                }`}
                              >
                                <div className="space-y-2.5">
                                  <div className="flex items-center justify-between">
                                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06]">
                                      {getCategoryIcon(m.category)}
                                    </div>
                                    {isHappyHour ? (
                                      <span className="rounded-full bg-orange-500/25 px-2 py-0.5 text-[10px] font-extrabold text-orange-300">
                                        🔥 Happy-Hour %{(Number(m.poolContributionBps) / 100).toFixed(0)}
                                      </span>
                                    ) : isJackpotStop ? (
                                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
                                        🏆 3/3 Ödül
                                      </span>
                                    ) : isDiscountReady ? (
                                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                                        ✨ İndirimli
                                      </span>
                                    ) : isLockedOrigin ? (
                                      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                                        🔒 Kilitli
                                      </span>
                                    ) : visitedHere ? (
                                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-300">
                                        ✓ Gidildi
                                      </span>
                                    ) : null}
                                  </div>

                                  <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                                      {m.category}
                                    </p>
                                    <h3 className="mt-0.5 text-sm font-extrabold text-white">
                                      {m.name}
                                    </h3>
                                    <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-400">
                                      {m.menuItem}
                                    </p>
                                  </div>
                                </div>

                                <div className="mt-3 flex items-baseline justify-between border-t border-white/10 pt-2.5">
                                  <span className="text-[10px] text-zinc-400">
                                    Kredi: +{formatMon(mintedPreview)}
                                  </span>
                                  <span className="font-mono text-xs font-extrabold text-white">
                                    {formatMon(m.itemPrice)} MON
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* LoopAI Smart Concierge Panel */}
                      <div className="bento-surface rounded-3xl p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#836EF9] to-emerald-500">
                              <Bot className="h-5 w-5 text-white" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="text-sm font-extrabold text-white">
                                  LoopAI Akıllı Rota & Kazanç Asistanı
                                </h3>
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                  Canlı Zincir Verisi
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-400">
                                Cüzdan bakiyenizi ve esnaf havuzunu analiz edip en kârlı sonraki durağı seçer
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Quick AI Scenario Pills */}
                        <div className="mt-3.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setAiMode("next")}
                            className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                              aiMode === "next"
                                ? "bg-[#836EF9] text-white"
                                : "bg-white/[0.05] text-zinc-300 hover:bg-white/10"
                            }`}
                          >
                            🎯 En Kârlı Sonraki Durağım
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiMode("budget")}
                            className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                              aiMode === "budget"
                                ? "bg-[#836EF9] text-white"
                                : "bg-white/[0.05] text-zinc-300 hover:bg-white/10"
                            }`}
                          >
                            💰 3 Durak Tam Kazanç Hesabı
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiMode("merchant")}
                            className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                              aiMode === "merchant"
                                ? "bg-[#836EF9] text-white"
                                : "bg-white/[0.05] text-zinc-300 hover:bg-white/10"
                            }`}
                          >
                            📊 Esnaf Komisyon Avantajı
                          </button>
                        </div>

                        {/* AI Insight Output Box */}
                        <div className="mt-3.5 rounded-2xl border border-[#836EF9]/30 bg-black/45 p-4">
                          <p className="text-xs font-extrabold text-[#cfc7ff]">
                            {aiInsight.headline}
                          </p>
                          <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                            {aiInsight.body}
                          </p>

                          {aiInsight.recommendedMerchant && (
                            <div className="mt-3 flex justify-end">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedMerchantId(
                                    aiInsight.recommendedMerchant!.id.toString()
                                  )
                                }
                                className="flex items-center gap-1.5 rounded-xl bg-emerald-600/90 px-3.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-500"
                              >
                                <Zap className="h-3.5 w-3.5" />
                                <span>
                                  {aiInsight.recommendedMerchant.name} Kasasına Yükle →
                                </span>
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Ask LoopAI Free Input */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!aiCustomPrompt.trim()) return;
                            setAiSubmittedPrompt(aiCustomPrompt.trim());
                            setAiMode("custom");
                          }}
                          className="mt-3 flex gap-2"
                        >
                          <input
                            type="text"
                            value={aiCustomPrompt}
                            onChange={(e) => setAiCustomPrompt(e.target.value)}
                            placeholder="LoopAI'ya sor: Örn. 'Kahve içtim akşam en kârlı nereye gideyim?'"
                            className="flex-1 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-[#836EF9] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#836EF9]"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Sor</span>
                          </button>
                        </form>

                        {/* Merchant Empty-Hour / Happy-Hour Magnet Controls */}
                        <div className="mt-4 border-t border-white/10 pt-3.5">
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-[11px] font-extrabold text-orange-300">
                              🔥 Esnaf Boş Saat (Happy-Hour) Kredi Mıknatısı (On-Chain)
                            </span>
                            <span className="text-[10px] text-zinc-400">
                              Dükkan sakinse kredi oranını artırıp müşteri çekin
                            </span>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {merchants.map((m) => {
                              const boosted = Number(m.poolContributionBps) >= 3500;
                              const isBusy = busyAction === `hh-${m.id.toString()}`;
                              return (
                                <button
                                  key={`hh-btn-${m.id.toString()}`}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleToggleHappyHour(m)}
                                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-left text-[11px] font-bold transition disabled:opacity-50 ${
                                    boosted
                                      ? "border-orange-400/60 bg-orange-500/20 text-orange-200 hover:bg-orange-500/30"
                                      : "border-white/10 bg-white/[0.04] text-zinc-300 hover:border-orange-400/40 hover:text-white"
                                  }`}
                                >
                                  <span className="truncate">{m.category}</span>
                                  <span className="ml-1 shrink-0 font-mono text-[10px]">
                                    {isBusy
                                      ? "..."
                                      : boosted
                                      ? "🔥 %40 (Kapat)"
                                      : "%25 → %40 Aç"}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Confirmed Blockchain Receipt Pop-out */}
                      {lastReceipt && (
                        <div className="animate-receipt receipt-paper rounded-2xl p-4">
                          <div className="flex items-center justify-between border-b border-dashed border-white/15 pb-2.5">
                            <div className="flex items-center gap-2">
                              <Receipt className="h-4 w-4 text-emerald-400" />
                              <span className="font-mono text-xs font-bold text-emerald-300">
                                ONAYLANMIŞ MONAD POS FİŞİ
                              </span>
                            </div>
                            <span className="font-mono text-xs font-bold text-white">
                              ⚡ {lastReceipt.latencyMs} ms
                            </span>
                          </div>

                          <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono text-xs">
                            <div>
                              <span className="text-zinc-400">İşletme: </span>
                              <strong className="text-white">
                                {lastReceipt.merchantName}
                              </strong>
                            </div>
                            <div className="text-right">
                              <span className="text-zinc-400">Ödenen: </span>
                              <strong className="text-white">
                                {lastReceipt.paidMon} MON
                              </strong>
                            </div>
                            <div>
                              <span className="text-zinc-400">İndirim: </span>
                              <strong className="text-emerald-300">
                                -{lastReceipt.savedMon} MON
                              </strong>
                            </div>
                            <div className="text-right">
                              <span className="text-zinc-400">Yeni Kredi: </span>
                              <strong className="text-[#c4baff]">
                                +{lastReceipt.mintedCreditMon} MON
                              </strong>
                            </div>
                          </div>

                          {lastReceipt.completedFullLoop && (
                            <div className="mt-2.5 rounded-xl bg-amber-500/20 px-3 py-1.5 text-center text-xs font-extrabold text-amber-200">
                              🎉 3/3 Tam Tur Tamamlandı — Otomatik MON Cashback Cüzdanınıza Yattı!
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* RIGHT 5 COLS: CLASSIC CONTACTLESS POS CHECKOUT TERMINAL */}
                    {selectedMerchant && posCalc && (
                      <div className="lg:col-span-5">
                        <div className="pos-terminal-shell sticky top-24 rounded-3xl p-5 sm:p-6">
                          {/* POS Terminal Hardware Top Bar */}
                          <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
                            <div className="flex items-center gap-2">
                              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400" />
                              <span className="font-mono text-[11px] font-bold tracking-wider text-zinc-300">
                                POS TERMİNAL #{selectedMerchant.id.toString().padStart(2, "0")}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-emerald-300">
                              <Wifi className="h-4 w-4" />
                              <span className="font-mono text-[11px] font-semibold">
                                TEMASSIZ HAZIR
                              </span>
                            </div>
                          </div>

                          {/* Selected Shop Display */}
                          <div className="mt-4 flex items-center justify-between gap-3">
                            <div>
                              <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase text-zinc-300">
                                {selectedMerchant.category}
                              </span>
                              <h3 className="mt-1 text-xl font-extrabold text-white">
                                {selectedMerchant.name}
                              </h3>
                              <p className="text-xs text-zinc-400">
                                {selectedMerchant.menuItem}
                              </p>
                            </div>

                            <div className="rounded-2xl bg-white p-2 shadow-md">
                              <QRCodeSVG
                                value={`looppay://pos/${contractAddress}/merchant/${selectedMerchant.id.toString()}/amount/${formatMon(
                                  posCalc.netPayableWei
                                )}`}
                                size={68}
                                level="M"
                              />
                            </div>
                          </div>

                          {/* Classic Itemized Receipt Screen */}
                          <div className="mt-5 space-y-2.5 rounded-2xl border border-white/10 bg-[#060811] p-4 font-mono text-xs">
                            <div className="flex justify-between text-zinc-400">
                              <span>Ürün Etiket Fiyatı</span>
                              <span
                                className={
                                  posCalc.canRedeemHere
                                    ? "line-through opacity-60"
                                    : "font-bold text-white"
                                }
                              >
                                {formatMon(selectedMerchant.itemPrice)} MON
                              </span>
                            </div>

                            {posCalc.canRedeemHere && (
                              <div className="flex justify-between font-bold text-emerald-300">
                                <span>LoopKredi İndirimi (Otomatik)</span>
                                <span>-{formatMon(posCalc.discountWei)} MON</span>
                              </div>
                            )}

                            {posCalc.isSameOriginShop && (
                              <div className="flex items-center justify-between text-[11px] text-amber-300">
                                <span>LoopKredi ({formatMon(customer.creditBalance)} MON)</span>
                                <span>🔒 Başka Esnafta Geçerli</span>
                              </div>
                            )}

                            <div className="border-t border-dashed border-white/15 pt-2.5">
                              <div className="flex items-baseline justify-between">
                                <span className="font-sans text-xs font-extrabold uppercase text-zinc-200">
                                  KASADA ÖDENECEK
                                </span>
                                <span className="text-2xl font-extrabold text-emerald-300">
                                  {formatMon(posCalc.netPayableWei)} MON
                                </span>
                              </div>
                            </div>

                            <div className="space-y-1 border-t border-white/10 pt-2.5 text-[11px] text-zinc-400">
                              <div className="flex justify-between">
                                <span>→ Esnaf Kasasına Anında (%75)</span>
                                <span className="text-zinc-200">
                                  {formatMon(posCalc.merchantDirectWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>→ Sana Basılacak Yeni LoopKredi</span>
                                <span className="font-bold text-[#c4baff]">
                                  +{formatMon(posCalc.nextCreditWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>→ 3/3 Tam Tur Jackpot Katkısı</span>
                                <span className="text-amber-300">
                                  +{formatMon(posCalc.jackpotAddWei)} MON
                                </span>
                              </div>
                            </div>
                          </div>

                          {posCalc.triggersJackpot && (
                            <div className="mt-3.5 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3.5 py-2 text-center text-xs font-extrabold text-amber-200">
                              🏆 3/3 Son Durak! Bu ödemeyle cüzdanınıza otomatik MON Cashback yatar!
                            </div>
                          )}

                          {/* Main Contactless POS Action Button */}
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
                              className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-extrabold text-white shadow-xl transition hover:brightness-110 disabled:opacity-60 ${
                                posCalc.triggersJackpot
                                  ? "bg-gradient-to-r from-amber-500 to-emerald-600 shadow-amber-500/20"
                                  : posCalc.canRedeemHere
                                  ? "bg-gradient-to-r from-emerald-600 to-teal-500 shadow-emerald-600/25"
                                  : "bg-gradient-to-r from-[#836EF9] to-indigo-600 shadow-[#836EF9]/30"
                              }`}
                            >
                              <CreditCard className="h-4 w-4" />
                              <span>
                                {busyAction ===
                                `pay-${selectedMerchant.id.toString()}`
                                  ? txStage === "wallet"
                                    ? "🦊 MetaMask Onayı Bekleniyor..."
                                    : "⚡ Monad Ağında Onaylanıyor..."
                                  : posCalc.canRedeemHere
                                  ? `İndirimli POS Öde (${formatMon(
                                      posCalc.netPayableWei
                                    )} MON)`
                                  : `POS İle Öde & Kredi Kazan (${formatMon(
                                      posCalc.netPayableWei
                                    )} MON)`}
                              </span>
                            </button>

                            {/* On-Chain Same-Shop Rule Enforcement Test Button */}
                            {posCalc.isSameOriginShop && (
                              <button
                                type="button"
                                disabled={
                                  busyAction ===
                                  `rule-${selectedMerchant.id.toString()}`
                                }
                                onClick={() => handleTestSameShopRule(selectedMerchant)}
                                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 py-2.5 text-xs font-bold text-rose-300 transition hover:bg-rose-500/20"
                              >
                                <Lock className="h-3.5 w-3.5" />
                                <span>
                                  {busyAction ===
                                  `rule-${selectedMerchant.id.toString()}`
                                    ? "Kontrat Kuralı Kontrol Ediliyor..."
                                    : "Krediyi Aynı Dükkânda Harcamayı Dene (Kontrat Testi)"}
                                </span>
                              </button>
                            )}

                            {sameShopRevertProof?.merchantId ===
                              selectedMerchant.id.toString() && (
                              <div className="animate-receipt rounded-xl border border-rose-500/50 bg-rose-950/70 p-3 text-xs text-rose-100">
                                <p className="font-extrabold text-rose-300">
                                  🚫 MONAD AKILLI KONTRATI ENGELLEDİ:
                                </p>
                                <p className="mt-1 font-mono text-[11px]">
                                  &quot;{sameShopRevertProof.reason}&quot;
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

            {/* TAB 2: GIFT CREDIT & ONBOARD NEW MERCHANT */}
            {activeTab === "network" && (
              <div className="grid gap-6 md:grid-cols-2">
                <form
                  onSubmit={handleGiftCredit}
                  className="bento-surface flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-extrabold text-white">
                      <Gift className="h-5 w-5 text-emerald-400" />
                      <span>LoopKredini Arkadaşına Pasla</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Kahveni içtin ama sinemaya gidemiyor musun? Kazandığın krediyi tek tıkla arkadaşının cüzdanına gönder; arkadaşın indirimli sinemaya gitsin, esnaf yine yeni müşteri kazansın!
                    </p>

                    <div className="rounded-2xl bg-black/45 p-3.5 text-xs">
                      <span className="text-zinc-400">Aktif Gönderilebilir Kredi: </span>
                      <strong className="font-mono text-sm text-emerald-300">
                        {formatMon(customer.creditBalance)} MON
                      </strong>
                      {creditOriginMerchant && (
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Kaynak Kilit: {creditOriginMerchant.name} dışındaki tüm esnaflarda geçerli.
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-zinc-400">
                        Arkadaşının Cüzdan Adresi (0x...)
                      </label>
                      <input
                        type="text"
                        required
                        value={friendAddress}
                        onChange={(e) => setFriendAddress(e.target.value)}
                        className="w-full rounded-xl border border-white/15 bg-black/45 px-3.5 py-2.5 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busyAction === "gift" || customer.creditBalance <= BigInt(0)
                    }
                    className="mt-5 w-full rounded-xl bg-emerald-600 py-3 text-xs font-extrabold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                  >
                    {busyAction === "gift"
                      ? "Gönderiliyor..."
                      : `Krediyi Arkadaşına Gönder (${formatMon(
                          customer.creditBalance
                        )} MON)`}
                  </button>
                </form>

                <form
                  onSubmit={handleRegisterMerchant}
                  className="bento-surface flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-extrabold text-white">
                      <PlusCircle className="h-5 w-5 text-[#836EF9]" />
                      <span>Koalisyona Yeni Esnaf Ekle (İzinsiz)</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Herhangi bir yerel işletme aracı onayı olmadan ortak havuza katılıp diğer esnafların müşterilerini kendi POS kasasına çekebilir.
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
                          className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "registerMerchant"}
                    className="mt-5 w-full rounded-xl bg-[#836EF9] py-3 text-xs font-extrabold text-white transition hover:bg-[#725af6] disabled:opacity-50"
                  >
                    {busyAction === "registerMerchant"
                      ? "Kaydediliyor..."
                      : "İşletmeyi Monad Testnet'e Ekle"}
                  </button>
                </form>
              </div>
            )}

            {/* TAB 3: MERCHANT WIN-WIN ANALYTICS & LIVE ACTIVITY */}
            {activeTab === "analytics" && (
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="bento-surface space-y-3.5 rounded-3xl p-6 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-emerald-400" />
                    <h3 className="text-base font-extrabold text-white">
                      Esnaf Gelir & Çapraz Müşteri Tablosu (100% On-Chain)
                    </h3>
                  </div>

                  {merchants.length === 0 ? (
                    <p className="text-xs text-zinc-400">Henüz kayıtlı işletme yok.</p>
                  ) : (
                    <div className="space-y-3">
                      {merchants.map((m) => (
                        <div
                          key={m.id.toString()}
                          className="rounded-2xl border border-white/10 bg-black/40 p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              {getCategoryIcon(m.category)}
                              <div>
                                <p className="text-sm font-extrabold text-white">
                                  {m.name}{" "}
                                  <span className="text-xs font-normal text-zinc-400">
                                    ({m.category})
                                  </span>
                                </p>
                                <p className="font-mono text-[11px] text-zinc-500">
                                  Kasa: {shortAddr(m.wallet)}
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="font-mono text-base font-extrabold text-emerald-300">
                                {formatMon(m.directRevenueEarned + m.bonusRevenueEarned)} MON
                              </p>
                              <p className="text-[10px] text-zinc-400">
                                Kasaya Giren Net Gelir
                              </p>
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-2.5 text-center text-[11px]">
                            <div>
                              <span className="text-zinc-400">Satış Adedi: </span>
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

                <div className="bento-surface space-y-3.5 rounded-3xl p-6 lg:col-span-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-extrabold text-white">
                      Canlı POS İşlem Akışı
                    </h3>
                    <ArrowRight className="h-4 w-4 text-zinc-500" />
                  </div>

                  {activities.length === 0 ? (
                    <p className="text-xs text-zinc-400">
                      Henüz POS işlemi yapılmadı. İlk ödemeyle birlikte blokzincir kayıtları burada akar.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {activities.map((act) => {
                        const m = merchantMap[act.merchantId.toString()];
                        return (
                          <div
                            key={act.id.toString()}
                            className="rounded-2xl border border-white/10 bg-black/40 p-3.5 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-white">
                                #{act.id.toString()} •{" "}
                                {m?.name || `Esnaf #${act.merchantId.toString()}`}
                              </span>
                              <span className="font-mono text-[11px] text-zinc-400">
                                {shortAddr(act.customer)}
                              </span>
                            </div>
                            <p className="mt-1 font-mono text-[11px] text-zinc-300">
                              POS Ödeme: <strong>{formatMon(act.cashPaid)} MON</strong>
                              {act.creditUsed > BigInt(0) && (
                                <span className="text-emerald-300">
                                  {" "}
                                  (-{formatMon(act.creditUsed)} MON İndirim)
                                </span>
                              )}
                            </p>
                            {act.jackpotPaid > BigInt(0) && (
                              <p className="mt-1.5 rounded-lg bg-amber-500/20 px-2.5 py-1 font-bold text-amber-200">
                                🎉 3/3 Tam Tur! +{formatMon(act.jackpotPaid)} MON Cashback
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
