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

  // Guaranteed MetaMask connection + Monad Testnet switch before any write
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

  // Use distinct merchant treasury wallet (Account 2) so customer Account 1 visibly deducts exact MON!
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

  // Bulletproof POS Checkout: live on-chain getQuote + explicit gas limit so MetaMask ALWAYS opens & deducts exact MON!
  const handlePosCheckout = async (m: OnChainMerchant, wantCredit: boolean) => {
    if (!contractAddress) return;
    try {
      setBusyAction(`pay-${m.id.toString()}`);
      setTxStage("wallet");
      const { client, signer } = await getReadyWalletClient();

      // Fetch exact live quote from Monad Testnet (drpc.org) so msg.value ALWAYS matches Solidity require!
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

      setFeedback({
        type: "info",
        title: `POS Ödeme Onayı Bekleniyor — ${formatMon(finalPayable)} MON`,
        detail: `${m.name} kasasından ${formatMon(
          finalPayable
        )} MON ödemek için açılan MetaMask penceresinde Onayla'ya tıklayın.`,
      });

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
        setAiMode("next");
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

  const aiInsight = useMemo(() => {
    if (merchants.length === 0) {
      return {
        headline: "LoopAI Hazır — Esnaf Ağını Başlatın",
        body: "Koalisyon esnafları kaydedildiği anda cüzdanınıza ve havuz oranlarına göre en kârlı rota hesaplanır.",
        recommendedMerchant: null as OnChainMerchant | null,
      };
    }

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

    const anyEligible = eligibleUnvisitedList[0] || eligibleAnyList[0] || merchants[0];
    const isRecommendedHappyHour = Number(anyEligible.poolContributionBps) >= 3500;
    const recCreditWei = creditYieldOf(anyEligible);
    const step = Number(customer.currentLoopCount);

    if (aiMode === "custom" && aiSubmittedPrompt.trim()) {
      const q = aiSubmittedPrompt.toLowerCase();
      if (q.includes("esnaf") || q.includes("reklam") || q.includes("komisyon")) {
        return {
          headline: "LoopAI Esnaf Verimlilik Analizi",
          body: `Aracı uygulamalar %30-35 komisyon keserken LoopPay'de esnaf kasasına anında %75 net ödeme gider. Kalan %25 ortak havuzda komşu esnaftan sıfır reklam maliyetiyle müşteri (${protocolStats.totalCrossMerchantVisits.toString()} ziyaret) çeker.`,
          recommendedMerchant: anyEligible,
        };
      }
      return {
        headline: `LoopAI Yanıtı ("${aiSubmittedPrompt}")`,
        body:
          customer.creditBalance > BigInt(0)
            ? `Cüzdanınızda ${creditOriginMerchant?.name || "önceki duraktan"} gelen ${formatMon(
                customer.creditBalance
              )} MON kredi var. Şimdi ${anyEligible.name} kasasında öderseniz anında -${formatMon(
                customer.creditBalance
              )} MON indirim ve +${formatMon(recCreditWei)} MON yeni kredi kazanırsınız.`
            : `Başlangıç için önerilen durak: ${anyEligible.name}. İlk harcamanız +${formatMon(
                recCreditWei
              )} MON LoopKredi üretir ve 3/3 Tam Tur sayacını başlatır.`,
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
        headline: "3 Duraklı Maksimum Kazanç Hesabı",
        body: `Normalde ${formatMon(p * BigInt(3))} MON tutacak 3 harcamada; LoopKredi indirimleri (${formatMon(
          cred * BigInt(2)
        )} MON) + 3/3 Tam Tur nakit iadesi (~${formatMon(
          totalJack
        )} MON) ile net maliyetiniz ~${formatMon(netOut)} MON'a düşer ve cüzdanınızda +${formatMon(
          cred
        )} MON kredi kalır.`,
        recommendedMerchant: anyEligible,
      };
    }

    if (aiMode === "merchant") {
      return {
        headline: "Esnaf Koalisyon Özeti",
        body: `Ağda ${merchants.length} işletme aktif ve toplam ${formatMon(
          protocolStats.totalVolumeSettled
        )} MON ciro döndü. Sakin saatte olan işletmeler tek tıkla Happy-Hour (%40) açıp müşterileri anında çekebilir.`,
        recommendedMerchant: anyEligible,
      };
    }

    if (customer.creditBalance === BigInt(0)) {
      return {
        headline: isRecommendedHappyHour
          ? `🔥 Happy-Hour Fırsatı: ${anyEligible.name} ile Başlayın!`
          : `Önerilen Başlangıç: ${anyEligible.name} (Durak 1/3)`,
        body: isRecommendedHappyHour
          ? `${anyEligible.name} şu an %40 Happy-Hour başlattı! Buradan başlarsanız tek seferde +${formatMon(
              recCreditWei
            )} MON yüksek LoopKredi kazanırsınız.`
          : `${anyEligible.name} POS kasasından ilk alışverişinizi yaptığınız anda diğer esnaflarda geçerli +${formatMon(
              recCreditWei
            )} MON LoopKredi cüzdanınıza tanımlanır.`,
        recommendedMerchant: anyEligible,
      };
    }

    if (step === 2 && !visitedSet.has(anyEligible.id.toString())) {
      return {
        headline: `🏆 Son Durak: ${anyEligible.name} 3/3 Jackpot'u Tetikliyor!`,
        body: `2 farklı durağı tamamladınız! ${anyEligible.name} kasasında hem ${formatMon(
          customer.creditBalance
        )} MON indirim alacak hem de 3/3 Tam Tur Cashback ödülünü anında cüzdanınıza çekeceksiniz.`,
        recommendedMerchant: anyEligible,
      };
    }

    return {
      headline: isRecommendedHappyHour
        ? `🔥 Happy-Hour Mıknatısı: ${anyEligible.name} +%60 Fazla Kredi Veriyor!`
        : `En Kârlı Sonraki Durak: ${anyEligible.name}`,
      body: isRecommendedHappyHour
        ? `${anyEligible.name} şu an %40 Happy-Hour modunda! ${formatMon(
            customer.creditBalance
          )} MON indiriminizi burada kullanıp sıradaki durak için +${formatMon(
            recCreditWei
          )} MON kredi kazanın.`
        : `${creditOriginMerchant?.name || "Önceki esnaftan"} gelen ${formatMon(
            customer.creditBalance
          )} MON indiriminiz burada aktif! Ödeme yaptığınızda sıradaki esnaf için +${formatMon(
            recCreditWei
          )} MON yeni kredi basılır.`,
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
    if (lower.includes("kahve")) return <Coffee className={`${className} text-amber-600`} />;
    if (lower.includes("sinema") || lower.includes("film"))
      return <Film className={`${className} text-[#6E56CF]`} />;
    if (lower.includes("restoran") || lower.includes("yemek") || lower.includes("burger"))
      return <Utensils className={`${className} text-emerald-600`} />;
    return <Store className={`${className} text-sky-600`} />;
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
    <div className="min-h-screen pb-20 text-[#0b0f19]">
      {/* Crisp Editorial Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#e6e8f0] bg-white/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0b0f19] text-white shadow-sm">
              <Repeat className="h-5 w-5 text-[#a78bfa]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold tracking-tight text-[#0b0f19]">
                  LoopPay
                </span>
                <span className="rounded-full bg-[#6E56CF]/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#6E56CF]">
                  MONAD • 10143
                </span>
              </div>
              <p className="text-xs text-slate-500">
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
                  className="flex items-center gap-1.5 rounded-l-xl border border-[#e6e8f0] bg-[#f8f9fc] px-3 py-1.5 text-xs text-slate-700 transition hover:border-[#6E56CF]/40 hover:text-[#0b0f19]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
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
                  className="border border-l-0 border-[#e6e8f0] bg-white px-2.5 py-1.5 text-xs text-slate-700 transition hover:bg-[#6E56CF] hover:text-white"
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
                  className="rounded-r-xl border border-l-0 border-[#e6e8f0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-[#0b0f19]"
                >
                  Değiştir
                </button>
              </div>
            )}

            {contractAddress && (
              <button
                onClick={() => fetchChainState()}
                disabled={isLoadingChain}
                className="flex items-center gap-1.5 rounded-xl border border-[#e6e8f0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingChain ? "animate-spin text-[#6E56CF]" : ""}`}
                />
                <span>Yenile</span>
              </button>
            )}

            {account ? (
              <div className="flex items-center gap-2 rounded-xl border border-[#e6e8f0] bg-[#0b0f19] px-3.5 py-1.5 text-xs text-white shadow-sm">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono font-semibold">{shortAddr(account)}</span>
                <span className="rounded-lg bg-white/10 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  {formatMon(walletBalance, 3)} MON
                </span>
              </div>
            ) : (
              <button
                onClick={() => connectWallet()}
                disabled={busyAction === "connect"}
                className="flex items-center gap-2 rounded-xl bg-[#0b0f19] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#1e2538] disabled:opacity-60"
              >
                <Wallet className="h-4 w-4 text-[#a78bfa]" />
                <span>{busyAction === "connect" ? "Bağlanıyor..." : "MetaMask Bağla"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6">
        {/* Wrong Chain Alert */}
        {isWrongChain && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
              <span>
                MetaMask şu an farklı bir ağda. İşlem yapmak için{" "}
                <strong>Monad Testnet (10143)</strong> ağına geçin.
              </span>
            </div>
            <button
              onClick={() => connectWallet()}
              className="rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
            >
              Monad Testnet&apos;e Geç
            </button>
          </div>
        )}

        {/* Live Feedback Banner */}
        {feedback && (
          <div
            className={`animate-receipt rounded-2xl border p-4 shadow-sm ${
              feedback.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                : feedback.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-950"
                : "border-[#6E56CF]/25 bg-[#6E56CF]/[0.06] text-[#1e1b4b]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                {feedback.type === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                ) : feedback.type === "error" ? (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                ) : (
                  <Zap className="mt-0.5 h-5 w-5 shrink-0 animate-pulse text-[#6E56CF]" />
                )}
                <div>
                  <p className="text-sm font-bold">{feedback.title}</p>
                  <p className="mt-0.5 text-xs opacity-85">{feedback.detail}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {feedback.latencyMs !== undefined && (
                  <span className="rounded-xl bg-white px-3 py-1 font-mono text-xs font-bold text-emerald-700 shadow-xs">
                    ⚡ {feedback.latencyMs} ms
                  </span>
                )}
                {feedback.txHash && (
                  <a
                    href={`${MONAD_EXPLORER_URL}/tx/${feedback.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-xl bg-[#0b0f19] px-3 py-1 text-xs font-bold text-white transition hover:bg-slate-800"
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

        {/* Editorial Hero + Animated Coalition Circuit */}
        <section className="editorial-card rounded-3xl p-6">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-lg space-y-2.5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Harcadığın Para Yanmaz • Yerel Esnaf Döngüsünde Büyür</span>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#0b0f19] sm:text-[26px] sm:leading-tight">
                Kahvecide Öde, Sinemada İndirimli Kullan, Restoranda Nakit Ödül Kazan.
              </h1>
              <p className="text-xs leading-relaxed text-slate-600">
                Bağımsız yerel işletmeler aracı uygulamalara %30 komisyon vermek yerine Monad üzerinde ortak likidite kasasında birleşir. Kontrat aynı dükkânda kredi kullanımını kilitler; her ödeme komşu esnafa gerçek müşteri taşır.
              </p>
            </div>

            {/* Clean Animated SVG Loop Circuit */}
            <div className="relative flex items-center justify-between gap-1.5 rounded-2xl border border-[#e6e8f0] bg-[#f8f9fc] px-4 py-4 sm:gap-2.5">
              <svg
                className="pointer-events-none absolute inset-x-8 top-1/2 h-2 -translate-y-1/2 overflow-visible"
                width="84%"
                height="8"
              >
                <line x1="0%" y1="4" x2="100%" y2="4" stroke="#e2e8f0" strokeWidth="2" />
                <line
                  x1="0%"
                  y1="4"
                  x2="100%"
                  y2="4"
                  stroke="#6E56CF"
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
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : isNext
                        ? "pulse-violet border-[#6E56CF] bg-white text-[#0b0f19] shadow-sm"
                        : "border-[#e6e8f0] bg-white text-slate-500"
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
                    ? "border-amber-400 bg-amber-50 text-amber-900 shadow-sm"
                    : "border-amber-200 bg-amber-50/60 text-amber-800"
                }`}
              >
                <Award className="mb-1 h-4 w-4 text-amber-600" />
                <span className="text-[11px] font-extrabold">Jackpot</span>
                <span className="font-mono text-[9px]">
                  {customer.completedLoops.toString()}x Tur
                </span>
              </div>
            </div>
          </div>

          {/* 4 Minimalist Metric Pills */}
          {contractAddress && (
            <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#eef0f6] pt-5 sm:grid-cols-4">
              <div className="rounded-2xl bg-[#f8f9fc] px-4 py-3">
                <p className="text-[11px] font-medium text-slate-500">Aktif LoopKredin</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-emerald-600">
                  {formatMon(customer.creditBalance)} MON
                </p>
              </div>

              <div className="rounded-2xl bg-[#f8f9fc] px-4 py-3">
                <p className="text-[11px] font-medium text-slate-500">Toplam Kazancın</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-amber-600">
                  +{formatMon(customer.totalDiscountSaved + customer.totalCashbackEarned)}{" "}
                  MON
                </p>
              </div>

              <div className="rounded-2xl bg-[#f8f9fc] px-4 py-3">
                <p className="text-[11px] font-medium text-slate-500">Toplam Esnaf Cirosu</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-[#0b0f19]">
                  {formatMon(protocolStats.totalVolumeSettled)} MON
                </p>
              </div>

              <div className="rounded-2xl bg-[#f8f9fc] px-4 py-3">
                <p className="text-[11px] font-medium text-slate-500">Monad Onay Hızı</p>
                <p className="mt-0.5 font-mono text-lg font-extrabold text-[#6E56CF]">
                  {lastLatencyMs !== null ? `⚡ ${lastLatencyMs} ms` : "Hazır • <1 sn"}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Contract Deploy / Setup Card */}
        {!contractAddress && (
          <section className="editorial-card rounded-3xl p-6">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#6E56CF]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#6E56CF]">
                  Adım 1 • Sıfır Sahte Veri
                </span>
                <h2 className="mt-1.5 text-lg font-extrabold text-[#0b0f19]">
                  LoopPay v2 (Happy-Hour + POS) Kontratını Yükleyin
                </h2>
                <p className="text-xs text-slate-600">
                  Tek tıkla MetaMask üzerinden Monad Testnet&apos;e yükleyin veya mevcut kontrat adresinizi bağlayın.
                </p>
              </div>
              <button
                onClick={handleDeployContract}
                disabled={isDeploying}
                className="flex shrink-0 items-center gap-2 rounded-xl bg-[#0b0f19] px-5 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
              >
                <Flame className="h-4 w-4 text-amber-400" />
                <span>
                  {isDeploying ? "Monad Testnet'e Yükleniyor..." : "Yeni Kontrat Deploy Et"}
                </span>
              </button>
            </div>
            <div className="mt-4 flex flex-col gap-2 border-t border-[#eef0f6] pt-4 sm:flex-row">
              <input
                type="text"
                value={manualAddressInput}
                onChange={(e) => setManualAddressInput(e.target.value)}
                placeholder="Veya mevcut LoopPay kontrat adresini yapıştırın (0x...)"
                className="flex-1 rounded-xl border border-[#e6e8f0] bg-[#f8f9fc] px-3.5 py-2 font-mono text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
              />
              <button
                onClick={handleAttachExistingContract}
                className="rounded-xl border border-[#e6e8f0] bg-white px-4 py-2 text-xs font-bold text-[#0b0f19] hover:bg-slate-50"
              >
                Adresi Bağla
              </button>
            </div>
          </section>
        )}

        {contractAddress && (
          <>
            {/* Segmented Tab Bar */}
            <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#e6e8f0] bg-white p-1.5 shadow-xs">
              <button
                onClick={() => setActiveTab("pos")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "pos"
                    ? "bg-[#0b0f19] text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-50 hover:text-[#0b0f19]"
                }`}
              >
                <CreditCard className="h-4 w-4" />
                <span>1. POS Kasası & LoopAI</span>
              </button>

              <button
                onClick={() => setActiveTab("network")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "network"
                    ? "bg-[#0b0f19] text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-50 hover:text-[#0b0f19]"
                }`}
              >
                <Gift className="h-4 w-4" />
                <span>2. Kredi Pasla & Esnaf Ekle</span>
              </button>

              <button
                onClick={() => setActiveTab("analytics")}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  activeTab === "analytics"
                    ? "bg-[#0b0f19] text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-50 hover:text-[#0b0f19]"
                }`}
              >
                <BarChart3 className="h-4 w-4" />
                <span>3. Esnaf Kasaları & Akış</span>
              </button>
            </div>

            {/* TAB 1: SPLIT WORKSPACE — LEFT (SHOPS + LOOPAI) | RIGHT (MATTE-BLACK POS DEVICE) */}
            {activeTab === "pos" && (
              <>
                {merchants.length === 0 ? (
                  <div className="editorial-card rounded-3xl p-8 text-center">
                    <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#6E56CF]/10">
                      <Store className="h-7 w-7 text-[#6E56CF]" />
                    </div>
                    <h2 className="text-xl font-extrabold text-[#0b0f19]">
                      3&apos;lü Yerel Esnaf Ağını Başlatın
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-600">
                      Tek işlemle <strong>☕ Kayseri Kahve Evi</strong>,{" "}
                      <strong>🎬 Erciyes Sinema</strong> ve{" "}
                      <strong>🍔 Meydan Gurme Restoran</strong> işletmelerini Monad Testnet&apos;e kaydedin.
                    </p>

                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      <div className="flex items-center gap-2 rounded-xl border border-[#e6e8f0] bg-[#f8f9fc] px-3.5 py-2.5 text-xs">
                        <span className="text-slate-600">Menü Fiyatı (MON):</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.02"
                          value={bootstrapPriceMon}
                          onChange={(e) => setBootstrapPriceMon(e.target.value)}
                          className="w-20 rounded-lg border border-[#e6e8f0] bg-white px-2 py-1 font-mono font-bold text-[#0b0f19] focus:outline-none"
                        />
                      </div>

                      <button
                        onClick={handleBootstrapTrio}
                        disabled={busyAction === "bootstrap"}
                        className="flex items-center gap-2 rounded-xl bg-[#0b0f19] px-6 py-3 text-xs font-extrabold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
                      >
                        <PlusCircle className="h-4 w-4 text-[#a78bfa]" />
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
                          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                            1. İşletme Seç (POS Kasasına Yüklenir)
                          </h2>
                          <span className="text-[11px] text-slate-500">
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
                                    ? "border-[#0b0f19] bg-white shadow-md ring-2 ring-[#0b0f19]/10"
                                    : isHappyHour
                                    ? "border-orange-300 bg-orange-50/40 hover:border-orange-400"
                                    : isJackpotStop
                                    ? "border-amber-300 bg-amber-50/40 hover:border-amber-400"
                                    : isDiscountReady
                                    ? "border-emerald-300 bg-emerald-50/30 hover:border-emerald-400"
                                    : "border-[#e6e8f0] bg-white hover:border-slate-300"
                                }`}
                              >
                                <div className="space-y-2.5">
                                  <div className="flex items-center justify-between">
                                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f4f5fa]">
                                      {getCategoryIcon(m.category)}
                                    </div>
                                    {isHappyHour ? (
                                      <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-extrabold text-orange-700">
                                        🔥 %{(Number(m.poolContributionBps) / 100).toFixed(0)}
                                      </span>
                                    ) : isJackpotStop ? (
                                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                                        🏆 3/3
                                      </span>
                                    ) : isDiscountReady ? (
                                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
                                        İndirim
                                      </span>
                                    ) : isLockedOrigin ? (
                                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                        🔒 Kilitli
                                      </span>
                                    ) : visitedHere ? (
                                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                        ✓ Gidildi
                                      </span>
                                    ) : null}
                                  </div>

                                  <div>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                      {m.category}
                                    </p>
                                    <h3 className="mt-0.5 text-sm font-extrabold text-[#0b0f19]">
                                      {m.name}
                                    </h3>
                                    <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                                      {m.menuItem}
                                    </p>
                                  </div>
                                </div>

                                <div className="mt-3 flex items-baseline justify-between border-t border-[#eef0f6] pt-2.5">
                                  <span className="font-mono text-[10px] font-semibold text-[#6E56CF]">
                                    +{formatMon(mintedPreview)} Kredi
                                  </span>
                                  <span className="font-mono text-xs font-extrabold text-[#0b0f19]">
                                    {formatMon(m.itemPrice)} MON
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* LoopAI & Happy-Hour Control Surface */}
                      <div className="editorial-card rounded-3xl p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#6E56CF] text-white">
                              <Bot className="h-5 w-5" />
                            </div>
                            <div>
                              <h3 className="text-sm font-extrabold text-[#0b0f19]">
                                LoopAI Rota & Kazanç Asistanı
                              </h3>
                              <p className="text-[11px] text-slate-500">
                                Canlı kontrat bakiyenize göre en yüksek kredi ve indirimi hesaplar
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                ["next", "🎯 En Kârlı Durak"],
                                ["budget", "💰 Kazanç Hesabı"],
                                ["merchant", "📊 Esnaf Özeti"],
                              ] as const
                            ).map(([mode, label]) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => setAiMode(mode)}
                                className={`rounded-xl px-2.5 py-1 text-[11px] font-bold transition ${
                                  aiMode === mode
                                    ? "bg-[#0b0f19] text-white"
                                    : "bg-[#f4f5fa] text-slate-600 hover:bg-slate-200"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="mt-3.5 rounded-2xl border border-[#e6e8f0] bg-[#f8f9fc] p-4">
                          <p className="text-xs font-extrabold text-[#0b0f19]">
                            {aiInsight.headline}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-slate-600">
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
                                className="flex items-center gap-1.5 rounded-xl bg-[#6E56CF] px-3.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#5c45b8]"
                              >
                                <Zap className="h-3.5 w-3.5" />
                                <span>
                                  {aiInsight.recommendedMerchant.name} Kasasına Yükle →
                                </span>
                              </button>
                            </div>
                          )}
                        </div>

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
                            placeholder="LoopAI'ya sor: Örn. 'Kahve içtim, akşam nereye gideyim?'"
                            className="flex-1 rounded-xl border border-[#e6e8f0] bg-white px-3.5 py-2 text-xs text-[#0b0f19] placeholder:text-slate-400 focus:border-[#6E56CF] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="flex items-center gap-1.5 rounded-xl bg-[#0b0f19] px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Sor</span>
                          </button>
                        </form>

                        {/* Merchant Happy-Hour Controls */}
                        <div className="mt-4 border-t border-[#eef0f6] pt-3.5">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                            <span className="text-[11px] font-extrabold text-orange-700">
                              🔥 Esnaf Boş Saat (Happy-Hour) Kredi Mıknatısı
                            </span>
                            <span className="text-[10px] text-slate-500">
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
                                      ? "border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100"
                                      : "border-[#e6e8f0] bg-[#f8f9fc] text-slate-700 hover:border-orange-300"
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
                        <div className="animate-receipt editorial-card rounded-2xl border-emerald-200 bg-emerald-50/50 p-4">
                          <div className="flex items-center justify-between border-b border-dashed border-emerald-300 pb-2.5">
                            <div className="flex items-center gap-2">
                              <Receipt className="h-4 w-4 text-emerald-700" />
                              <span className="font-mono text-xs font-extrabold text-emerald-800">
                                ONAYLANMIŞ MONAD POS FİŞİ
                              </span>
                            </div>
                            <span className="rounded-lg bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-700">
                              ⚡ {lastReceipt.latencyMs} ms
                            </span>
                          </div>

                          <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono text-xs text-slate-800">
                            <div>
                              <span className="text-slate-500">İşletme: </span>
                              <strong>{lastReceipt.merchantName}</strong>
                            </div>
                            <div className="text-right">
                              <span className="text-slate-500">Ödenen: </span>
                              <strong>{lastReceipt.paidMon} MON</strong>
                            </div>
                            <div>
                              <span className="text-slate-500">İndirim: </span>
                              <strong className="text-emerald-700">
                                -{lastReceipt.savedMon} MON
                              </strong>
                            </div>
                            <div className="text-right">
                              <span className="text-slate-500">Yeni Kredi: </span>
                              <strong className="text-[#6E56CF]">
                                +{lastReceipt.mintedCreditMon} MON
                              </strong>
                            </div>
                          </div>

                          {lastReceipt.completedFullLoop && (
                            <div className="mt-2.5 rounded-xl bg-amber-100 px-3 py-1.5 text-center text-xs font-extrabold text-amber-900">
                              🎉 3/3 Tam Tur Tamamlandı — Otomatik MON Cashback Cüzdanınıza Yattı!
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* RIGHT 5 COLS: SLEEK MATTE-BLACK PHYSICAL POS DEVICE */}
                    {selectedMerchant && posCalc && (
                      <div className="lg:col-span-5">
                        <div className="pos-device sticky top-24 rounded-[28px] p-5 text-white sm:p-6">
                          {/* Hardware Bezel Header */}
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

                          {/* Merchant Identity on POS Screen */}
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

                          {/* Crisp White Thermal Paper Receipt Preview */}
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

                          {/* Tactile POS Pay Button */}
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
                                  ? "bg-emerald-500 hover:bg-emerald-400"
                                  : "bg-[#6E56CF] hover:bg-[#7c65dc]"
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
                  className="editorial-card flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-extrabold text-[#0b0f19]">
                      <Gift className="h-5 w-5 text-emerald-600" />
                      <span>LoopKredini Arkadaşına Pasla</span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Kahveni içtin ama bugün sinemaya gidemiyor musun? Kazandığın krediyi tek tıkla arkadaşının cüzdanına gönder; arkadaşın indirimli sinemaya gitsin!
                    </p>

                    <div className="rounded-2xl bg-[#f8f9fc] p-3.5 text-xs">
                      <span className="text-slate-500">Gönderilebilir Kredin: </span>
                      <strong className="font-mono text-sm text-emerald-700">
                        {formatMon(customer.creditBalance)} MON
                      </strong>
                      {creditOriginMerchant && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Kaynak Kilit: {creditOriginMerchant.name} dışındaki tüm esnaflarda geçerli.
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Arkadaşının Cüzdan Adresi (0x...)
                      </label>
                      <input
                        type="text"
                        required
                        value={friendAddress}
                        onChange={(e) => setFriendAddress(e.target.value)}
                        className="w-full rounded-xl border border-[#e6e8f0] bg-white px-3.5 py-2.5 font-mono text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busyAction === "gift" || customer.creditBalance <= BigInt(0)
                    }
                    className="mt-5 w-full rounded-xl bg-emerald-600 py-3 text-xs font-extrabold text-white transition hover:bg-emerald-700 disabled:opacity-40"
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
                  className="editorial-card flex flex-col justify-between rounded-3xl p-6"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-base font-extrabold text-[#0b0f19]">
                      <PlusCircle className="h-5 w-5 text-[#6E56CF]" />
                      <span>Koalisyona Yeni Esnaf Ekle (İzinsiz)</span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Herhangi bir yerel işletme aracı onayı olmadan ortak havuza katılıp komşu esnafların müşterilerini kendi POS kasasına çekebilir.
                    </p>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">
                          İşletme Adı
                        </label>
                        <input
                          type="text"
                          required
                          value={newMName}
                          onChange={(e) => setNewMName(e.target.value)}
                          className="w-full rounded-xl border border-[#e6e8f0] bg-white px-3 py-2 text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">
                          Kategori
                        </label>
                        <input
                          type="text"
                          required
                          value={newMCat}
                          onChange={(e) => setNewMCat(e.target.value)}
                          className="w-full rounded-xl border border-[#e6e8f0] bg-white px-3 py-2 text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-slate-500">
                          Ürün / Menü
                        </label>
                        <input
                          type="text"
                          required
                          value={newMItem}
                          onChange={(e) => setNewMItem(e.target.value)}
                          className="w-full rounded-xl border border-[#e6e8f0] bg-white px-3 py-2 text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">
                          Fiyat (MON)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={newMPrice}
                          onChange={(e) => setNewMPrice(e.target.value)}
                          className="w-full rounded-xl border border-[#e6e8f0] bg-white px-3 py-2 font-mono text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">
                          Havuz Payı (%)
                        </label>
                        <input
                          type="number"
                          min="5"
                          max="50"
                          required
                          value={newMContribPct}
                          onChange={(e) => setNewMContribPct(e.target.value)}
                          className="w-full rounded-xl border border-[#e6e8f0] bg-white px-3 py-2 font-mono text-xs text-[#0b0f19] focus:border-[#6E56CF] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "registerMerchant"}
                    className="mt-5 w-full rounded-xl bg-[#0b0f19] py-3 text-xs font-extrabold text-white transition hover:bg-slate-800 disabled:opacity-50"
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
                <div className="editorial-card space-y-3.5 rounded-3xl p-6 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-emerald-600" />
                    <h3 className="text-base font-extrabold text-[#0b0f19]">
                      Esnaf Gelir & Çapraz Müşteri Tablosu (On-Chain)
                    </h3>
                  </div>

                  {merchants.length === 0 ? (
                    <p className="text-xs text-slate-500">Henüz kayıtlı işletme yok.</p>
                  ) : (
                    <div className="space-y-3">
                      {merchants.map((m) => (
                        <div
                          key={m.id.toString()}
                          className="rounded-2xl border border-[#e6e8f0] bg-[#f8f9fc] p-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              {getCategoryIcon(m.category)}
                              <div>
                                <p className="text-sm font-extrabold text-[#0b0f19]">
                                  {m.name}{" "}
                                  <span className="text-xs font-normal text-slate-500">
                                    ({m.category})
                                  </span>
                                </p>
                                <p className="font-mono text-[11px] text-slate-500">
                                  Kasa Cüzdanı: {shortAddr(m.wallet)}
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="font-mono text-base font-extrabold text-emerald-700">
                                {formatMon(m.directRevenueEarned + m.bonusRevenueEarned)} MON
                              </p>
                              <p className="text-[10px] text-slate-500">
                                Toplam Net Kazanç
                              </p>
                            </div>
                          </div>

                          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[#e6e8f0] pt-2.5 text-center text-[11px]">
                            <div>
                              <span className="text-slate-500">Satış: </span>
                              <strong className="text-[#0b0f19]">
                                {m.totalSalesCount.toString()}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Ağdan Gelen: </span>
                              <strong className="text-emerald-700">
                                {m.loopTrafficCount.toString()} müşteri
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Tur Bonusu: </span>
                              <strong className="font-mono text-amber-700">
                                +{formatMon(m.bonusRevenueEarned)} MON
                              </strong>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="editorial-card space-y-3.5 rounded-3xl p-6 lg:col-span-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-extrabold text-[#0b0f19]">
                      Canlı POS İşlem Akışı
                    </h3>
                    <ArrowRight className="h-4 w-4 text-slate-400" />
                  </div>

                  {activities.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Henüz POS işlemi yapılmadı. İlk ödemeyle birlikte blokzincir kayıtları burada akar.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {activities.map((act) => {
                        const m = merchantMap[act.merchantId.toString()];
                        return (
                          <div
                            key={act.id.toString()}
                            className="rounded-2xl border border-[#e6e8f0] bg-[#f8f9fc] p-3.5 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-extrabold text-[#0b0f19]">
                                #{act.id.toString()} •{" "}
                                {m?.name || `Esnaf #${act.merchantId.toString()}`}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {shortAddr(act.customer)}
                              </span>
                            </div>
                            <p className="mt-1 font-mono text-[11px] text-slate-700">
                              Ödeme: <strong>{formatMon(act.cashPaid)} MON</strong>
                              {act.creditUsed > BigInt(0) && (
                                <span className="text-emerald-700">
                                  {" "}
                                  (-{formatMon(act.creditUsed)} MON İndirim)
                                </span>
                              )}
                            </p>
                            {act.jackpotPaid > BigInt(0) && (
                              <p className="mt-1.5 rounded-lg bg-amber-100 px-2.5 py-1 font-bold text-amber-900">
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
