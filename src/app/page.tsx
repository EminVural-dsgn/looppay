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

interface AiChatMessage {
  id: string;
  role: "user" | "ai";
  title?: string;
  text: string;
  actionMerchantId?: string;
  actionMerchantName?: string;
  actionTab?: ActiveTab;
  actionLabel?: string;
}

type ActiveTab = "pos" | "network" | "analytics";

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

  // Live 100% On-Chain State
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

  // Interactive Smart LoopAI Chat state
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
          title: "Monad Testnet okuma hatası",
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

  const connectWallet = async (): Promise<Address | null> => {
    if (!window.ethereum) {
      setFeedback({
        type: "error",
        title: "MetaMask bulunamadı",
        detail: "Lütfen tarayıcınızda MetaMask eklentisinin kurulu ve açık olduğundan emin olun.",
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
        title: "Cüzdan bağlantısı başarısız",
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
      throw new Error("MetaMask hesabı seçilemedi. Lütfen MetaMask'ı açıp bağlayın.");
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

      setFeedback({
        type: "info",
        title: "MetaMask Onayı Bekleniyor",
        detail: "LoopPay akıllı kontratını Monad Testnet'e yüklemek için MetaMask'ta Onayla'ya tıklayın.",
      });

      const hash = await client.deployContract({
        abi: LOOP_PAY_ABI,
        bytecode: LOOP_PAY_BYTECODE,
        account: signer,
        chain: monadTestnet,
        gas: BigInt(3500000),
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
        title: "LoopPay Kontratı Monad Testnet'te Canlıya Alındı!",
        detail: `Kontrat Adresi: ${deployedAddr} (${elapsed} ms).`,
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

      setFeedback({
        type: "info",
        title: "MetaMask Onayı Bekleniyor",
        detail: "3 esnafı (Kahveci, Sinema, Restoran) Monad Testnet'e kaydetmek için MetaMask'ta Onayla'ya tıklayın.",
      });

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
        title: "3'lü Esnaf Koalisyonu Başlatıldı!",
        detail: `Kayseri Kahve Evi, Erciyes Sinema ve Meydan Gurme Restoran POS kasası hazır (${elapsed} ms).`,
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Koalisyon başlatılamadı",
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

  const handlePosCheckout = async (m: OnChainMerchant, wantCredit: boolean) => {
    if (!contractAddress) return;
    try {
      setBusyAction(`pay-${m.id.toString()}`);
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();

      const [cashRequired, discountApplied, creditToMint, canRedeem] =
        await publicClient.readContract({
          address: contractAddress,
          abi: LOOP_PAY_ABI,
          functionName: "getQuote",
          args: [signer, m.id, wantCredit],
        });

      const finalUseCredit = wantCredit && canRedeem;
      const finalPayable = finalUseCredit ? cashRequired : m.itemPrice;
      const finalDiscount = finalUseCredit ? discountApplied : BigInt(0);

      const visitedIds = customer.currentLoopMerchants
        .slice(0, Number(customer.currentLoopCount))
        .map((x) => x.toString());
      const willCompleteFullLoop =
        Number(customer.currentLoopCount) === 2 &&
        !visitedIds.includes(m.id.toString());

      let gasLimit = BigInt(850000);
      try {
        const est = await publicClient.estimateContractGas({
          address: contractAddress,
          abi: LOOP_PAY_ABI,
          functionName: "payAtMerchant",
          args: [m.id, finalUseCredit],
          value: finalPayable,
          account: signer,
        });
        gasLimit = (est * BigInt(125)) / BigInt(100);
      } catch {
        gasLimit = BigInt(850000);
      }

      setFeedback({
        type: "info",
        title: `POS Ödeme Onayı Bekleniyor — ${formatMon(finalPayable)} MON`,
        detail: `${m.name} kasasından ${formatMon(
          finalPayable
        )} MON ödemek için MetaMask'ta Onayla'ya tıklayın.`,
      });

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
        throw new Error("İşlem zincirde revert oldu. Lütfen bakiyenizi ve kredi durumunuzu kontrol edin.");
      }

      setLastLatencyMs(elapsed);

      setLastReceipt({
        merchantName: m.name,
        category: m.category,
        menuItem: m.menuItem,
        paidMon: formatMon(finalPayable),
        savedMon: formatMon(finalDiscount),
        mintedCreditMon: formatMon(creditToMint),
        completedFullLoop: willCompleteFullLoop,
        latencyMs: elapsed,
        txHash: hash,
      });

      if (willCompleteFullLoop) {
        setFeedback({
          type: "success",
          title: `🎉 3/3 TAM TUR JACKPOT! (${m.name})`,
          detail: `Kasada ${formatMon(
            finalPayable
          )} MON ödendi. Ortak Havuzdan cüzdanınıza otomatik MON Cashback ve 3 esnafa hız bonusu aktarıldı! (${elapsed} ms)`,
          txHash: hash,
          latencyMs: elapsed,
        });
      } else {
        setFeedback({
          type: "success",
          title: `Ödeme Onaylandı — +${formatMon(creditToMint)} MON LoopKredi Kazanıldı!`,
          detail: `${m.name} kasasına ${formatMon(
            finalPayable
          )} MON ödendi (${elapsed} ms). Krediniz diğer esnaflarda aktif!`,
          txHash: hash,
          latencyMs: elapsed,
        });
      }

      await fetchChainState(contractAddress, signer);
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
        title: "LoopKredi Arkadaşına Gönderildi!",
        detail: `${formatMon(amount)} MON kredi ${shortAddr(target)} adresine aktarıldı (${elapsed} ms).`,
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
        title: `"${newMName}" Koalisyona Katıldı!`,
        detail: `Yeni işletme Monad Testnet'e kaydedildi (${elapsed} ms).`,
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

      setFeedback({
        type: "info",
        title: `${m.name} — Happy-Hour Güncelleniyor`,
        detail: `Havuz oranı %${(Number(targetBps) / 100).toFixed(
          0
        )} yapılıyor. MetaMask penceresinde Onayla'ya tıklayın.`,
      });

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
      const newCreditPreview =
        (((m.itemPrice * targetBps) / BigInt(10000)) * BigInt(7000)) / BigInt(10000);

      setFeedback({
        type: "success",
        title: isCurrentlyBoosted
          ? `${m.name} Normal Orana (%25) Döndü`
          : `🔥 ${m.name} Happy-Hour Başlattı (%40 Havuz • +${formatMon(
              newCreditPreview
            )} MON Kredi)!`,
        detail: isCurrentlyBoosted
          ? `Standart %25 oranına dönüldü (${elapsed} ms).`
          : `LoopAI artık müşterileri +%60 daha yüksek kredi veren ${m.name} kasasına yönlendiriyor (${elapsed} ms).`,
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
        title: "Happy-Hour güncellenemedi",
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

  // Smart Turkish Intent-Aware LoopAI Response Generator (reads live on-chain data!)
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
          text: "Önce 3'lü yerel esnaf ağını Monad Testnet'e kaydedin; ardından canlı cüzdan ve havuz verilerinize göre rota çıkarabilirim.",
        };
      }

      const creditYieldOf = (m: OnChainMerchant) =>
        (m.itemPrice * m.poolContributionBps * BigInt(7000)) / BigInt(100000000);

      // 1. Check for gift/friend intent
      if (q.includes("arkadas") || q.includes("pasla") || q.includes("hediye") || q.includes("gonder")) {
        return {
          id,
          role: "ai",
          title: "Kredi Paslama Önerisi",
          text:
            customer.creditBalance > BigInt(0)
              ? `Şu an cüzdanında ${formatMon(
                  customer.creditBalance
                )} MON aktif LoopKredi var. Bugün kullanamayacaksan tek tıkla arkadaşının cüzdanına paslayabilirsin — arkadaşın indirimli harcar, esnaf yeni müşteri kazanır!`
              : "Şu an gönderilebilir aktif LoopKredin yok. Önce herhangi bir esnafta alışveriş yaparak kredi kazanabilirsin.",
          actionTab: "network",
          actionLabel: "🎁 Kredi Paslama Ekranına Git →",
        };
      }

      // 2. Check for merchant/business commission question
      if (q.includes("esnaf") || q.includes("reklam") || q.includes("komisyon") || q.includes("kazanc")) {
        const bestShop = [...merchants].sort((a, b) =>
          creditYieldOf(b) > creditYieldOf(a) ? 1 : -1
        )[0];
        return {
          id,
          role: "ai",
          title: "Esnaf & Müşteri Kazanç Analizi",
          text: `Geleneksel platformlar %30-35 komisyon keserken LoopPay'de esnaf kasasına anında %75 net ödeme gider. Kalan %25 ortak havuzda komşu esnaftan sıfır reklam maliyetiyle müşteri (${protocolStats.totalCrossMerchantVisits.toString()} ziyaret) çeker ve 3/3 Tam Tur'da hem müşteri hem 3 esnaf ekstra MON bonus alır.`,
          actionMerchantId: bestShop.id.toString(),
          actionMerchantName: bestShop.name,
          actionLabel: `⚡ ${bestShop.name} Kasasına Git →`,
        };
      }

      // 3. Detect specific target merchant mentioned in prompt!
      // Crucial: for "kahveden sonra sinemaya gideyim", find the LAST mentioned merchant (destination after "sonra")!
      const afterSonra = q.includes("sonra") ? q.split("sonra").slice(1).join(" ") : q;
      const findMentionedMerchant = (text: string): OnChainMerchant | null => {
        let bestMatch: { merchant: OnChainMerchant; pos: number } | null = null;
        for (const m of merchants) {
          const keywords: string[] = [
            m.name.toLowerCase(),
            m.category.toLowerCase(),
          ];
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
        const isHappyHour = Number(targetMerchant.poolContributionBps) >= 3500;
        const willCompleteLoop =
          Number(customer.currentLoopCount) === 2 &&
          !visitedSet.has(targetMerchant.id.toString());

        if (isLockedHere) {
          const alternative =
            merchants.find((m) => m.id !== targetMerchant.id) || merchants[0];
          return {
            id,
            role: "ai",
            title: `⚠️ ${targetMerchant.name} İçin Kredi Kilidi Var`,
            text: `Mevcut ${formatMon(
              customer.creditBalance
            )} MON kredin zaten ${targetMerchant.name}'den kazanıldığı için akıllı kontrat aynı dükkânda indirime izin vermez. İndirim kaybetmemek için önce ${alternative.name} (${alternative.category}) durağına geçmeni öneririm!`,
            actionMerchantId: alternative.id.toString(),
            actionMerchantName: alternative.name,
            actionLabel: `⚡ ${alternative.name} Kasasına Git →`,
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
          title: `🎯 Harika Rota: ${targetMerchant.name} (${targetMerchant.category})`,
          text: `${
            hasCredit
              ? `${creditOriginMerchant?.name || "Önceki duraktan"} kazandığın ${formatMon(
                  discount
                )} MON indirim ${targetMerchant.name}'da hemen düşer ve kasada sadece ${formatMon(
                  netPay
                )} MON ödersin!`
              : `${targetMerchant.name} kasasında ${formatMon(
                  targetMerchant.itemPrice
                )} MON ödeyerek döngüyü başlatabilirsin.`
          } ${
            isHappyHour
              ? `🔥 Üstelik şu an %${(
                  Number(targetMerchant.poolContributionBps) / 100
                ).toFixed(0)} Happy-Hour aktif — +${formatMon(
                  nextCredit
                )} MON yüksek kredi kazanırsın!`
              : `Bu işlemden bir sonraki durak için +${formatMon(
                  nextCredit
                )} MON yeni LoopKredi kazanırsın.`
          }${
            willCompleteLoop
              ? " 🏆 Ayrıca bu durak 3/3 Tam Turu tamamlayıp cüzdanına otomatik MON Cashback yatırır!"
              : ""
          }`,
          actionMerchantId: targetMerchant.id.toString(),
          actionMerchantName: targetMerchant.name,
          actionLabel: `⚡ ${targetMerchant.name} Kasasına Götür →`,
        };
      }

      // 4. Default smart recommendation (Happy-Hour / Jackpot / Next Best Stop)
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
      const isHH = Number(best.poolContributionBps) >= 3500;
      const isFinalStop =
        Number(customer.currentLoopCount) === 2 && !visitedSet.has(best.id.toString());

      return {
        id,
        role: "ai",
        title: isFinalStop
          ? `🏆 Son Durak: ${best.name} 3/3 Jackpot'u Açıyor!`
          : isHH
          ? `🔥 Happy-Hour Yakalandı: ${best.name}`
          : `🎯 En Kârlı Sonraki Durak: ${best.name}`,
        text:
          customer.creditBalance > BigInt(0)
            ? `Cüzdanındaki ${formatMon(
                customer.creditBalance
              )} MON kredini ${best.name} kasasında anında indirim olarak kullanabilir ve sıradaki esnaf için +${formatMon(
                bestCredit
              )} MON yeni kredi kazanabilirsin.`
            : `${best.name} ile ilk harcamanı yapıp +${formatMon(
                bestCredit
              )} MON LoopKredi üretebilir ve 3/3 Tam Tur ödül sayacını başlatabilirsin.`,
        actionMerchantId: best.id.toString(),
        actionMerchantName: best.name,
        actionLabel: `⚡ ${best.name} Kasasına Götür →`,
      };
    },
    [creditOriginMerchant, customer, merchants, protocolStats, visitedSet]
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
    }, 260);
  };

  // Default proactive AI card when chat is empty
  const defaultAiSuggestion = useMemo(
    () => generateSmartAiReply("en karli sonraki duragim neresi"),
    [generateSmartAiReply]
  );

  const getCategoryIcon = (cat: string, className = "h-5 w-5") => {
    const lower = cat.toLowerCase();
    if (lower.includes("kahve")) return <Coffee className={`${className} text-amber-400`} />;
    if (lower.includes("sinema") || lower.includes("film"))
      return <Film className={`${className} text-[#a78bfa]`} />;
    if (lower.includes("restoran") || lower.includes("yemek") || lower.includes("burger"))
      return <Utensils className={`${className} text-emerald-400`} />;
    return <Store className={`${className} text-sky-400`} />;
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
    <div className="min-h-screen pb-20 text-zinc-100">
      {/* Luxury Obsidian Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#050507]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 bg-gradient-to-br from-[#836EF9] to-[#4c3aa6] text-white shadow-lg shadow-[#836EF9]/25">
              <Repeat className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold tracking-tight text-white">
                  LoopPay
                </span>
                <span className="rounded-full border border-[#836EF9]/40 bg-[#836EF9]/15 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#c4b5fd]">
                  MONAD • 10143
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                AI Destekli Esnaf Ortak Likidite & POS Protokolü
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
                  <ExternalLink className="h-3 w-3 opacity-60" />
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
                  title="Kontrat adresini kopyala"
                  className="border border-l-0 border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-[#836EF9] hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    window.localStorage.removeItem(STORAGE_CONTRACT_KEY);
                    setContractAddress(null);
                    setMerchants([]);
                    setLastReceipt(null);
                  }}
                  title="Kontrat değiştir / Yeni kontrat yükle"
                  className="rounded-r-xl border border-l-0 border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-semibold text-zinc-400 transition hover:bg-white/10 hover:text-white"
                >
                  Değiştir
                </button>
              </div>
            )}

            {contractAddress && (
              <button
                onClick={() => fetchChainState()}
                disabled={isLoadingChain}
                className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingChain ? "animate-spin text-[#836EF9]" : ""}`}
                />
                <span>Yenile</span>
              </button>
            )}

            {account ? (
              <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-xs text-white">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono font-semibold">{shortAddr(account)}</span>
                <span className="rounded-lg bg-black/50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  {formatMon(walletBalance, 3)} MON
                </span>
              </div>
            ) : (
              <button
                onClick={() => connectWallet()}
                disabled={busyAction === "connect"}
                className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-black shadow-sm transition hover:bg-zinc-200 disabled:opacity-60"
              >
                <Wallet className="h-4 w-4" />
                <span>{busyAction === "connect" ? "Bağlanıyor..." : "MetaMask Bağla"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6">
        {/* Wrong Chain Alert */}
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
              onClick={() => connectWallet()}
              className="rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-bold text-black hover:bg-amber-400"
            >
              Monad Testnet&apos;e Geç
            </button>
          </div>
        )}

        {/* Live Feedback Banner */}
        {feedback && (
          <div
            className={`animate-receipt rounded-2xl border p-4 shadow-lg ${
              feedback.type === "success"
                ? "border-emerald-500/40 bg-emerald-950/50 text-emerald-100"
                : feedback.type === "error"
                ? "border-rose-500/45 bg-rose-950/55 text-rose-100"
                : "border-[#836EF9]/40 bg-[#15122b] text-indigo-100"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                {feedback.type === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                ) : feedback.type === "error" ? (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                ) : (
                  <Zap className="mt-0.5 h-5 w-5 shrink-0 animate-pulse text-[#a78bfa]" />
                )}
                <div>
                  <p className="text-sm font-bold">{feedback.title}</p>
                  <p className="mt-0.5 text-xs opacity-85">{feedback.detail}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {feedback.latencyMs !== undefined && (
                  <span className="rounded-xl border border-emerald-400/30 bg-black/50 px-3 py-1 font-mono text-xs font-bold text-emerald-300">
                    ⚡ {feedback.latencyMs} ms
                  </span>
                )}
                {feedback.txHash && (
                  <a
                    href={`${MONAD_EXPLORER_URL}/tx/${feedback.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-xl bg-white px-3 py-1 text-xs font-bold text-black transition hover:bg-zinc-200"
                  >
                    <span>Monadscan</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  onClick={() => setFeedback(null)}
                  className="rounded-lg px-2 py-1 text-xs opacity-50 hover:opacity-100"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Obsidian Hero + Animated Coalition Circuit */}
        <section className="obsidian-card rounded-3xl p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-lg space-y-2.5">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Harcadığın Para Yanmaz • Yerel Esnaf Döngüsünde Büyür</span>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-[26px] sm:leading-tight">
                Kahvecide Öde, Sinemada İndirimli Kullan, Restoranda Nakit Ödül Kazan.
              </h1>
              <p className="text-xs leading-relaxed text-zinc-400">
                Bağımsız yerel işletmeler aracı uygulamalara %30 komisyon vermek yerine Monad üzerinde ortak likidite kasasında birleşir. Kontrat aynı dükkânda kredi kullanımını kilitler; her ödeme komşu esnafa gerçek müşteri taşır.
              </p>
            </div>

            {/* Clean Animated SVG Loop Circuit */}
            <div className="relative flex items-center justify-between gap-1.5 rounded-2xl border border-white/[0.08] bg-black/50 px-4 py-4 sm:gap-2.5">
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
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth="2"
                />
                <line
                  x1="0%"
                  y1="4"
                  x2="100%"
                  y2="4"
                  stroke="#836EF9"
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
                    className={`relative z-10 flex min-w-[84px] flex-col items-center rounded-2xl border px-3 py-2.5 text-center transition hover:-translate-y-0.5 ${
                      done
                        ? "border-emerald-500/60 bg-emerald-950/80 text-emerald-200"
                        : isNext
                        ? "pulse-violet border-[#836EF9] bg-[#161332] text-white"
                        : "border-white/10 bg-[#0d0e14] text-zinc-400"
                    }`}
                  >
                    <IconComp className="mb-1 h-4 w-4" />
                    <span className="text-[11px] font-bold">{node.label}</span>
                    <span className="text-[9px] opacity-80">
                      {done ? "✓ Tamam" : node.sub}
                    </span>
                  </button>
                );
              })}

              <div
                className={`relative z-10 flex min-w-[80px] flex-col items-center rounded-2xl border px-3 py-2.5 text-center ${
                  Number(customer.currentLoopCount) === 2
                    ? "border-amber-400 bg-amber-950/90 text-amber-200"
                    : "border-amber-500/30 bg-[#14110b] text-amber-300"
                }`}
              >
                <Award className="mb-1 h-4 w-4 text-amber-400" />
                <span className="text-[11px] font-extrabold">Jackpot</span>
                <span className="font-mono text-[9px]">
                  {customer.completedLoops.toString()}x Tur
                </span>
              </div>
            </div>
          </div>

          {/* 4 Minimalist Metric Pills */}
          {contractAddress && (
            <div className="mt-6 grid grid-cols-2 gap-3 border-t border-white/[0.07] pt-5 sm:grid-cols-4">
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-400">Aktif LoopKredin</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-emerald-400">
                  {formatMon(customer.creditBalance)} MON
                </p>
              </div>

              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-400">Toplam Kazancın</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-amber-300">
                  +{formatMon(customer.totalDiscountSaved + customer.totalCashbackEarned)}{" "}
                  MON
                </p>
              </div>

              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-400">Toplam Esnaf Cirosu</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-white">
                  {formatMon(protocolStats.totalVolumeSettled)} MON
                </p>
              </div>

              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3">
                <p className="text-[11px] font-medium text-zinc-400">Monad Onay Hızı</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-[#b9adff]">
                  {lastLatencyMs !== null ? `⚡ ${lastLatencyMs} ms` : "Hazır • <1 sn"}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Contract Setup Card */}
        {!contractAddress && (
          <section className="obsidian-card rounded-3xl p-6">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#836EF9]/20 px-2.5 py-0.5 text-[11px] font-bold text-[#c4b5fd]">
                  Adım 1 • Sıfır Sahte Veri
                </span>
                <h2 className="mt-1.5 text-lg font-extrabold text-white">
                  LoopPay v2 (Happy-Hour + POS) Kontratını Yükleyin
                </h2>
                <p className="text-xs text-zinc-400">
                  Tek tıkla MetaMask üzerinden Monad Testnet&apos;e yükleyin veya mevcut kontrat adresinizi bağlayın.
                </p>
              </div>
              <button
                onClick={handleDeployContract}
                disabled={isDeploying}
                className="flex shrink-0 items-center gap-2 rounded-xl bg-white px-5 py-3 text-xs font-extrabold text-black shadow-sm transition hover:bg-zinc-200 disabled:opacity-60"
              >
                <Flame className="h-4 w-4 text-orange-500" />
                <span>
                  {isDeploying ? "Monad Testnet'e Yükleniyor..." : "Yeni Kontrat Deploy Et"}
                </span>
              </button>
            </div>
            <div className="mt-4 flex flex-col gap-2 border-t border-white/10 pt-4 sm:flex-row">
              <input
                type="text"
                value={manualAddressInput}
                onChange={(e) => setManualAddressInput(e.target.value)}
                placeholder="Veya mevcut LoopPay kontrat adresini yapıştırın (0x...)"
                className="flex-1 rounded-xl border border-white/10 bg-black/50 px-3.5 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
              />
              <button
                onClick={handleAttachExistingContract}
                className="rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20"
              >
                Adresi Bağla
              </button>
            </div>
          </section>
        )}

        {contractAddress && (
          <>
            {/* Segmented Tab Bar */}
            <div className="flex flex-wrap gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0d0e14] p-1.5">
              <button
                onClick={() => setActiveTab("pos")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "pos"
                    ? "bg-white text-black shadow-sm"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <CreditCard className="h-4 w-4" />
                <span>1. POS Kasası & LoopAI</span>
              </button>

              <button
                onClick={() => setActiveTab("network")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "network"
                    ? "bg-white text-black shadow-sm"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Gift className="h-4 w-4" />
                <span>2. Kredi Pasla & Esnaf Ekle</span>
              </button>

              <button
                onClick={() => setActiveTab("analytics")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "analytics"
                    ? "bg-white text-black shadow-sm"
                    : "text-zinc-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>3. Esnaf Kasaları & Akış</span>
              </button>
            </div>

            {/* TAB 1: SPLIT WORKSPACE */}
            {activeTab === "pos" && (
              <>
                {merchants.length === 0 ? (
                  <div className="obsidian-card rounded-3xl p-8 text-center">
                    <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#836EF9]/20">
                      <Store className="h-7 w-7 text-[#c4b5fd]" />
                    </div>
                    <h2 className="text-xl font-extrabold text-white">
                      3&apos;lü Yerel Esnaf Ağını Başlatın
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-400">
                      Tek işlemle <strong>☕ Kayseri Kahve Evi</strong>,{" "}
                      <strong>🎬 Erciyes Sinema</strong> ve{" "}
                      <strong>🍔 Meydan Gurme Restoran</strong> işletmelerini Monad Testnet&apos;e kaydedin.
                    </p>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/50 px-3.5 py-2.5 text-xs">
                        <span className="text-zinc-400">Menü Fiyatı (MON):</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.02"
                          value={bootstrapPriceMon}
                          onChange={(e) => setBootstrapPriceMon(e.target.value)}
                          className="w-20 rounded-lg border border-white/15 bg-white/10 px-2 py-1 font-mono font-bold text-white focus:outline-none"
                        />
                      </div>

                      <button
                        onClick={handleBootstrapTrio}
                        disabled={busyAction === "bootstrap"}
                        className="flex items-center gap-2 rounded-xl bg-white px-6 py-3 text-xs font-extrabold text-black transition hover:bg-zinc-200 disabled:opacity-60"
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
                    {/* LEFT 7 COLS */}
                    <div className="space-y-5 lg:col-span-7">
                      <div>
                        <div className="mb-2.5 flex items-center justify-between">
                          <h2 className="text-xs font-extrabold uppercase tracking-wider text-zinc-400">
                            1. İşletme Seç (Sağdaki POS Kasasına Yüklenir)
                          </h2>
                          <span className="text-[11px] text-zinc-500">
                            {merchants.length} İşletme Aktif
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
                                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition duration-200 hover:-translate-y-0.5 ${
                                  isSelected
                                    ? "border-white bg-[#171822] shadow-lg ring-1 ring-white/30"
                                    : isHappyHour
                                    ? "border-orange-500/50 bg-orange-500/[0.06] hover:border-orange-400"
                                    : isJackpotStop
                                    ? "border-amber-400/50 bg-amber-500/[0.06] hover:border-amber-400"
                                    : isDiscountReady
                                    ? "border-emerald-500/40 bg-emerald-500/[0.05] hover:border-emerald-400"
                                    : "border-white/[0.08] bg-[#0e1017] hover:border-white/25"
                                }`}
                              >
                                <div className="space-y-2.5">
                                  <div className="flex items-center justify-between">
                                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06]">
                                      {getCategoryIcon(m.category)}
                                    </div>
                                    {isHappyHour ? (
                                      <span className="rounded-full bg-orange-500/20 px-2 py-0.5 text-[10px] font-extrabold text-orange-300">
                                        🔥 %{(Number(m.poolContributionBps) / 100).toFixed(0)}
                                      </span>
                                    ) : isJackpotStop ? (
                                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
                                        🏆 3/3
                                      </span>
                                    ) : isDiscountReady ? (
                                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold text-emerald-300">
                                        İndirim
                                      </span>
                                    ) : isLockedOrigin ? (
                                      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                                        🔒 Kilitli
                                      </span>
                                    ) : visitedHere ? (
                                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                                        ✓ Gidildi
                                      </span>
                                    ) : null}
                                  </div>

                                  <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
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

                                <div className="mt-3 flex items-baseline justify-between border-t border-white/[0.07] pt-2.5">
                                  <span className="font-mono text-[10px] font-semibold text-[#b9adff]">
                                    +{formatMon(mintedPreview)} Kredi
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

                      {/* SMART INTERACTIVE LOOPAI CHAT CONCIERGE */}
                      <div className="obsidian-card rounded-3xl p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#836EF9] to-emerald-500 text-white">
                              <Bot className="h-5 w-5" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="text-sm font-extrabold text-white">
                                  LoopAI Akıllı Rota Asistanı
                                </h3>
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                  Canlı Aktif
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-400">
                                Ne yapmak istediğini yaz — seni en kârlı POS kasasına anında götüreyim
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Quick Prompt Chips */}
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {[
                            "Kahveden sonra sinemaya gideyim",
                            "Akşam yemeği için restorana gideyim",
                            "En kârlı sonraki durağım neresi?",
                            "Kredimi arkadaşıma paslayayım",
                          ].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => handleAskLoopAi(preset)}
                              className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-[#836EF9]/50 hover:bg-[#836EF9]/15 hover:text-white"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>

                        {/* Chat Thread */}
                        <div className="mt-3.5 max-h-64 space-y-2.5 overflow-y-auto rounded-2xl border border-white/[0.07] bg-black/50 p-3.5">
                          {aiMessages.length === 0 ? (
                            <div className="space-y-2">
                              <p className="text-xs font-extrabold text-[#c4b5fd]">
                                {defaultAiSuggestion.title}
                              </p>
                              <p className="text-xs leading-relaxed text-zinc-300">
                                {defaultAiSuggestion.text}
                              </p>
                              {defaultAiSuggestion.actionMerchantId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedMerchantId(
                                      defaultAiSuggestion.actionMerchantId!
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#836EF9] px-3.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#725af6]"
                                >
                                  <Zap className="h-3.5 w-3.5" />
                                  <span>{defaultAiSuggestion.actionLabel}</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            aiMessages.map((msg) =>
                              msg.role === "user" ? (
                                <div key={msg.id} className="flex justify-end">
                                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#836EF9] px-3.5 py-2 text-xs font-semibold text-white">
                                    {msg.text}
                                  </div>
                                </div>
                              ) : (
                                <div
                                  key={msg.id}
                                  className="animate-receipt rounded-2xl rounded-tl-sm border border-white/10 bg-[#12141e] p-3.5"
                                >
                                  {msg.title && (
                                    <p className="text-xs font-extrabold text-[#c4b5fd]">
                                      {msg.title}
                                    </p>
                                  )}
                                  <p className="mt-1 text-xs leading-relaxed text-zinc-200">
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
                                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-[11px] font-extrabold text-black transition hover:bg-emerald-400"
                                      >
                                        <Zap className="h-3.5 w-3.5" />
                                        <span>{msg.actionLabel}</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )
                            )
                          )}

                          {aiThinking && (
                            <div className="text-[11px] font-mono text-zinc-400 animate-pulse">
                              🤖 LoopAI canlı zincir verilerini analiz ediyor...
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
                            placeholder="Yaz: 'Kahveden sonra sinemaya gideyim' veya 'Restorana geçeyim'..."
                            className="flex-1 rounded-xl border border-white/10 bg-black/60 px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-[#836EF9] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-xs font-extrabold text-black transition hover:bg-zinc-200"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Sor</span>
                          </button>
                        </form>

                        {/* Merchant Happy-Hour Controls */}
                        <div className="mt-4 border-t border-white/[0.08] pt-3.5">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                            <span className="text-[11px] font-extrabold text-orange-300">
                              🔥 Esnaf Boş Saat (Happy-Hour) Kredi Mıknatısı
                            </span>
                            <span className="text-[10px] text-zinc-500">
                              Dükkân sakinse kredi oranını %40&apos;a çıkarıp müşteri çek
                            </span>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {merchants.map((m) => {
                              const boosted = Number(m.poolContributionBps) >= 3500;
                              const isBusy = busyAction === `hh-${m.id.toString()}`;
                              return (
                                <button
                                  key={`hh-${m.id.toString()}`}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleToggleHappyHour(m)}
                                  className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] font-bold transition disabled:opacity-50 ${
                                    boosted
                                      ? "border-orange-400/60 bg-orange-500/20 text-orange-200 hover:bg-orange-500/30"
                                      : "border-white/10 bg-white/[0.03] text-zinc-300 hover:border-orange-400/50 hover:text-white"
                                  }`}
                                >
                                  <span className="truncate">{m.category}</span>
                                  <span className="ml-1 shrink-0 font-mono text-[10px]">
                                    {isBusy
                                      ? "..."
                                      : boosted
                                      ? "🔥 %40 (Kapat)"
                                      : "%25 → %40"}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Confirmed Blockchain Receipt */}
                      {lastReceipt && (
                        <div className="animate-receipt rounded-2xl border border-emerald-500/40 bg-emerald-950/35 p-4">
                          <div className="flex items-center justify-between border-b border-dashed border-emerald-500/30 pb-2.5">
                            <div className="flex items-center gap-2">
                              <Receipt className="h-4 w-4 text-emerald-400" />
                              <span className="font-mono text-xs font-extrabold text-emerald-300">
                                ONAYLANMIŞ MONAD POS FİŞİ
                              </span>
                            </div>
                            <span className="rounded-lg bg-black/50 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-300">
                              ⚡ {lastReceipt.latencyMs} ms
                            </span>
                          </div>

                          <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono text-xs text-zinc-200">
                            <div>
                              <span className="text-zinc-400">İşletme: </span>
                              <strong className="text-white">{lastReceipt.merchantName}</strong>
                            </div>
                            <div className="text-right">
                              <span className="text-zinc-400">Ödenen: </span>
                              <strong className="text-white">{lastReceipt.paidMon} MON</strong>
                            </div>
                            <div>
                              <span className="text-zinc-400">İndirim: </span>
                              <strong className="text-emerald-300">
                                -{lastReceipt.savedMon} MON
                              </strong>
                            </div>
                            <div className="text-right">
                              <span className="text-zinc-400">Yeni Kredi: </span>
                              <strong className="text-[#c4b5fd]">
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

                    {/* RIGHT 5 COLS: PHYSICAL POS TERMINAL WITH CRISP WHITE RECEIPT */}
                    {selectedMerchant && posCalc && (
                      <div className="lg:col-span-5">
                        <div className="pos-device sticky top-24 rounded-[28px] p-5 text-white sm:p-6">
                          <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
                            <div className="flex items-center gap-2">
                              <span className="h-2 w-2 rounded-full bg-emerald-400" />
                              <span className="font-mono text-[11px] font-bold tracking-wider text-zinc-300">
                                POS #{selectedMerchant.id.toString().padStart(2, "0")} • MONAD
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 text-emerald-400">
                              <Wifi className="h-4 w-4" />
                              <span className="font-mono text-[10px] font-bold">
                                TEMASSIZ
                              </span>
                            </div>
                          </div>

                          <div className="mt-4 flex items-center justify-between gap-3">
                            <div>
                              <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase text-zinc-300">
                                {selectedMerchant.category}
                              </span>
                              <h3 className="mt-1 text-lg font-extrabold text-white">
                                {selectedMerchant.name}
                              </h3>
                              <p className="text-xs text-zinc-400">
                                {selectedMerchant.menuItem}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-white p-2 shadow-lg">
                              <QRCodeSVG
                                value={`looppay://pos/${contractAddress}/m/${selectedMerchant.id.toString()}`}
                                size={64}
                                level="M"
                              />
                            </div>
                          </div>

                          {/* Crisp White Thermal Receipt Paper */}
                          <div className="thermal-receipt mt-5 space-y-2 rounded-2xl p-4 font-mono text-xs">
                            <div className="flex justify-between text-slate-500">
                              <span>Ürün Etiket Fiyatı</span>
                              <span
                                className={
                                  posCalc.canRedeemHere
                                    ? "line-through opacity-60"
                                    : "font-bold text-[#0b0f19]"
                                }
                              >
                                {formatMon(selectedMerchant.itemPrice)} MON
                              </span>
                            </div>

                            {posCalc.canRedeemHere && (
                              <div className="flex justify-between font-bold text-emerald-700">
                                <span>LoopKredi İndirimi</span>
                                <span>-{formatMon(posCalc.discountWei)} MON</span>
                              </div>
                            )}

                            {posCalc.isSameOriginShop && (
                              <div className="flex items-center justify-between text-[11px] font-semibold text-amber-700">
                                <span>Kredi ({formatMon(customer.creditBalance)} MON)</span>
                                <span>🔒 Başka Esnafta Aktif</span>
                              </div>
                            )}

                            <div className="border-t border-dashed border-slate-300 pt-2.5">
                              <div className="flex items-baseline justify-between">
                                <span className="font-sans text-xs font-extrabold uppercase text-slate-700">
                                  ÖDENECEK TUTAR
                                </span>
                                <span className="text-2xl font-extrabold text-[#0b0f19]">
                                  {formatMon(posCalc.netPayableWei)} MON
                                </span>
                              </div>
                            </div>

                            <div className="space-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-500">
                              <div className="flex justify-between">
                                <span>Esnafa Anında Net Ciro</span>
                                <span className="font-semibold text-slate-800">
                                  {formatMon(posCalc.merchantDirectWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Kazanacağın Yeni Kredi</span>
                                <span className="font-bold text-[#6E56CF]">
                                  +{formatMon(posCalc.nextCreditWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>3/3 Jackpot Havuzuna</span>
                                <span className="font-semibold text-amber-700">
                                  +{formatMon(posCalc.jackpotAddWei)} MON
                                </span>
                              </div>
                            </div>
                          </div>

                          {posCalc.triggersJackpot && (
                            <div className="mt-3.5 rounded-xl border border-amber-400/50 bg-amber-500/20 px-3 py-2 text-center text-xs font-extrabold text-amber-200">
                              🏆 3/3 Son Durak! Ödeme anında otomatik MON Cashback yatar!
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
                              className={`flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-sm font-extrabold text-white shadow-lg transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60 ${
                                posCalc.triggersJackpot
                                  ? "bg-gradient-to-r from-amber-500 to-emerald-500"
                                  : posCalc.canRedeemHere
                                  ? "bg-emerald-500 text-black hover:bg-emerald-400"
                                  : "bg-[#836EF9] hover:bg-[#725af6]"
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
                                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25"
                              >
                                <Lock className="h-3.5 w-3.5" />
                                <span>
                                  {busyAction ===
                                  `rule-${selectedMerchant.id.toString()}`
                                    ? "Kontrat Kontrol Ediliyor..."
                                    : "Aynı Dükkânda Kredi Harcamayı Dene (Kontrat Testi)"}
                                </span>
                              </button>
                            )}

                            {sameShopRevertProof?.merchantId ===
                              selectedMerchant.id.toString() && (
                              <div className="animate-receipt rounded-xl border border-rose-400/50 bg-rose-950/80 p-3 text-xs text-rose-100">
                                <p className="font-extrabold text-rose-300">
                                  🚫 MONAD KONTRATI ENGELLEDİ:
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

            {/* TAB 2: GIFT CREDIT & REGISTER NEW MERCHANT */}
            {activeTab === "network" && (
              <div className="grid gap-6 md:grid-cols-2">
                <form
                  onSubmit={handleGiftCredit}
                  className="obsidian-card flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-extrabold text-white">
                      <Gift className="h-5 w-5 text-emerald-400" />
                      <span>LoopKredini Arkadaşına Pasla</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Kahveni içtin ama bugün sinemaya gidemiyor musun? Kazandığın krediyi tek tıkla arkadaşının cüzdanına gönder; arkadaşın indirimli sinemaya gitsin!
                    </p>

                    <div className="rounded-2xl border border-white/[0.06] bg-black/50 p-3.5 text-xs">
                      <span className="text-zinc-400">Gönderilebilir Kredin: </span>
                      <strong className="font-mono text-sm text-emerald-400">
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
                        className="w-full rounded-xl border border-white/10 bg-black/60 px-3.5 py-2.5 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busyAction === "gift" || customer.creditBalance <= BigInt(0)
                    }
                    className="mt-5 w-full rounded-xl bg-emerald-500 py-3 text-xs font-extrabold text-black transition hover:bg-emerald-400 disabled:opacity-40"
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
                  className="obsidian-card flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-extrabold text-white">
                      <PlusCircle className="h-5 w-5 text-[#a78bfa]" />
                      <span>Koalisyona Yeni Esnaf Ekle (İzinsiz)</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      Herhangi bir yerel işletme aracı onayı olmadan ortak havuza katılıp komşu esnafların müşterilerini kendi POS kasasına çekebilir.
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
                          className="w-full rounded-xl border border-white/10 bg-black/60 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/10 bg-black/60 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/10 bg-black/60 px-3 py-2 text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/10 bg-black/60 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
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
                          className="w-full rounded-xl border border-white/10 bg-black/60 px-3 py-2 font-mono text-xs text-white focus:border-[#836EF9] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "registerMerchant"}
                    className="mt-5 w-full rounded-xl bg-white py-3 text-xs font-extrabold text-black transition hover:bg-zinc-200 disabled:opacity-50"
                  >
                    {busyAction === "registerMerchant"
                      ? "Kaydediliyor..."
                      : "İşletmeyi Monad Testnet'e Ekle"}
                  </button>
                </form>
              </div>
            )}

            {/* TAB 3: MERCHANT EARNINGS & LIVE ON-CHAIN ACTIVITY */}
            {activeTab === "analytics" && (
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="obsidian-card space-y-3.5 rounded-3xl p-6 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-emerald-400" />
                    <h3 className="text-base font-extrabold text-white">
                      Esnaf Gelir & Çapraz Müşteri Tablosu (On-Chain)
                    </h3>
                  </div>

                  {merchants.length === 0 ? (
                    <p className="text-xs text-zinc-400">Henüz kayıtlı işletme yok.</p>
                  ) : (
                    <div className="space-y-3">
                      {merchants.map((m) => (
                        <div
                          key={m.id.toString()}
                          className="rounded-2xl border border-white/[0.08] bg-black/45 p-4"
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
                                  Kasa Cüzdanı: {shortAddr(m.wallet)}
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="font-mono text-base font-extrabold text-emerald-400">
                                {formatMon(m.directRevenueEarned + m.bonusRevenueEarned)} MON
                              </p>
                              <p className="text-[10px] text-zinc-400">
                                Toplam Net Kazanç
                              </p>
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.08] pt-2.5 text-center text-[11px]">
                            <div>
                              <span className="text-zinc-400">Satış: </span>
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

                <div className="obsidian-card space-y-3.5 rounded-3xl p-6 lg:col-span-5">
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
                            className="rounded-2xl border border-white/[0.08] bg-black/45 p-3.5 text-xs"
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
                              Ödeme: <strong>{formatMon(act.cashPaid)} MON</strong>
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
