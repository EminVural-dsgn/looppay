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
  AlertCircle,
  ArrowRight,
  Check,
  Coffee,
  Copy,
  ExternalLink,
  Film,
  Lock,
  Plus,
  RefreshCw,
  Send,
  Store,
  Utensils,
  Wallet,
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
        title: "Kontrat yüklendi",
        detail: `Kontrat Adresi: ${deployedAddr}`,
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
        detail: "0x ile başlayan 42 karakterlik geçerli bir adres girin.",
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
        title: "Esnaf ağı başlatıldı",
        detail: "Kahve Evi, Sinema ve Restoran POS terminalleri aktif.",
        txHash: hash,
        latencyMs: elapsed,
      });

      await fetchChainState(contractAddress, signer);
    } catch (err) {
      setFeedback({
        type: "error",
        title: "Başlatma hatası",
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
        title: "Kontrat aynı işletmede kredi kullanımını reddetti",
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

      setLastLatencyMs(elapsed);

      setLastReceipt({
        merchantName: m.name,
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
          title: `3/3 Tam Tur tamamlandı — Jackpot ödülü dağıtıldı`,
          detail: `${m.name} ödemesi onaylandı. Jackpot havuzundan cüzdanınıza nakit ödül ve 3 esnafa bonus aktarıldı.`,
          txHash: hash,
          latencyMs: elapsed,
        });
      } else {
        setFeedback({
          type: "success",
          title: `Ödeme onaylandı — +${formatMon(creditToMint)} MON kredi tanımlandı`,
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
        title: "Kredi aktarıldı",
        detail: `${formatMon(amount)} MON kredi ${shortAddr(target)} adresine gönderildi.`,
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
        title: `${newMName} ağa eklendi`,
        detail: "Yeni işletme POS listesine kaydedildi.",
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
          ? `${m.name} standart %25 oranına döndü`
          : `${m.name} %40 boş saat kampanyasını aktif etti`,
        detail: isCurrentlyBoosted
          ? "Havuz katkısı normale döndü."
          : "Müşteri kredisi ve Jackpot katkısı +%60 artırıldı.",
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

  // Smart Destination-Aware LoopAI Assistant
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
          title: "Esnaf ağı bekleniyor",
          text: "Önce 3'lü esnaf ağını başlatın; ardından canlı bakiye ve havuz oranlarına göre en uygun durağı seçebilirim.",
        };
      }

      const creditYieldOf = (m: OnChainMerchant) =>
        (m.itemPrice * m.poolContributionBps * BigInt(7000)) / BigInt(100000000);

      if (q.includes("arkadas") || q.includes("pasla") || q.includes("hediye") || q.includes("gonder")) {
        return {
          id,
          role: "ai",
          title: "Kredi transferi",
          text:
            customer.creditBalance > BigInt(0)
              ? `Cüzdanınızdaki ${formatMon(
                  customer.creditBalance
                )} MON aktif krediyi arkadaşınıza devredebilirsiniz.`
              : "Şu an devredilebilir aktif krediniz bulunmuyor.",
          actionTab: "network",
          actionLabel: "Transfer ekranına geç",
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
            title: `${targetMerchant.name} için kredi kilidi aktif`,
            text: `Mevcut ${formatMon(
              customer.creditBalance
            )} MON krediniz bu işletmeden kazanıldığı için aynı yerde kullanılamaz. İndirim için ${
              alternative.name
            } önerilir.`,
            actionMerchantId: alternative.id.toString(),
            actionLabel: `${alternative.name} kasasına götür`,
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
          title: `Önerilen rota: ${targetMerchant.name}`,
          text: `${
            hasCredit
              ? `${creditOriginMerchant?.name || "Önceki duraktan"} gelen ${formatMon(
                  discount
                )} MON indiriminiz düşer, kasada ${formatMon(netPay)} MON ödersiniz.`
              : `Kasada ${formatMon(targetMerchant.itemPrice)} MON ödeyerek döngüyü başlatırsınız.`
          } Sonraki durak için +${formatMon(nextCredit)} MON yeni kredi üretilir.${
            willCompleteLoop ? " Bu ödeme 3/3 Jackpot ödülünü anında tetikler." : ""
          }`,
          actionMerchantId: targetMerchant.id.toString(),
          actionLabel: `${targetMerchant.name} kasasına götür`,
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
          ? `Jackpot durağı: ${best.name}`
          : `Önerilen sonraki durak: ${best.name}`,
        text:
          customer.creditBalance > BigInt(0)
            ? `${formatMon(
                customer.creditBalance
              )} MON kredinizi ${best.name} kasasında indirim olarak kullanıp +${formatMon(
                bestCredit
              )} MON yeni kredi kazanabilirsiniz.`
            : `${best.name} kasasında ilk harcamayla +${formatMon(
                bestCredit
              )} MON LoopKredi üretebilirsiniz.`,
        actionMerchantId: best.id.toString(),
        actionLabel: `${best.name} kasasına götür`,
      };
    },
    [creditOriginMerchant, customer, merchants, visitedSet]
  );

  const handleAskLoopAi = (promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;

    const userMsg: AiChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: clean,
    };
    setAiMessages((prev) => [...prev.slice(-2), userMsg]);
    setAiInput("");
    setAiThinking(true);

    setTimeout(() => {
      const reply = generateSmartAiReply(clean);
      setAiMessages((prev) => [...prev.slice(-3), reply]);
      setAiThinking(false);
    }, 220);
  };

  const defaultAiSuggestion = useMemo(
    () => generateSmartAiReply("en karli sonraki duragim neresi"),
    [generateSmartAiReply]
  );

  // Minimal line glyph icons in Ivory #ededf3 per Mercury DESIGN.md
  const getCategoryIcon = (cat: string, className = "h-4 w-4") => {
    const lower = cat.toLowerCase();
    if (lower.includes("kahve")) return <Coffee className={`${className} text-[#ededf3]`} />;
    if (lower.includes("sinema") || lower.includes("film"))
      return <Film className={`${className} text-[#ededf3]`} />;
    if (lower.includes("restoran") || lower.includes("yemek") || lower.includes("burger"))
      return <Utensils className={`${className} text-[#ededf3]`} />;
    return <Store className={`${className} text-[#ededf3]`} />;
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
    <div className="min-h-screen bg-[#171721] pb-20 text-[#ededf3]">
      {/* Mercury Transparent Frosted Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#171721]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-4">
          {/* Brand Mark */}
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#ededf3]/30">
              <div className="h-3 w-3 rounded-full bg-[#ededf3]" />
            </div>
            <span className="mercury-heading text-[18px]">LoopPay</span>
            <span className="rounded-full bg-[#272735] px-3 py-1 text-[12px] tracking-[0.01em] text-[#c3c3cc]">
              Monad Testnet
            </span>
          </div>

          {/* Center Navigation Pills */}
          {contractAddress && (
            <nav className="flex items-center gap-1 rounded-full bg-[#1e1e2a] p-1">
              {(
                [
                  ["pos", "POS & Döngü"],
                  ["network", "Transfer & Kayıt"],
                  ["analytics", "Esnaf Kasaları"],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setActiveTab(tabKey)}
                  className={`rounded-[40px] px-5 py-2 text-[14px] transition ${
                    activeTab === tabKey
                      ? "bg-[#272735] font-medium text-[#ededf3]"
                      : "text-[#c3c3cc] hover:text-[#ededf3]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          )}

          {/* Right Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {contractAddress && (
              <div className="flex items-center gap-1.5">
                <a
                  href={`${MONAD_EXPLORER_URL}/address/${contractAddress}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mercury-btn-ghost flex items-center gap-1.5 px-4 py-2 text-[13px]"
                >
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
                  title="Kopyala"
                  className="mercury-btn-ghost p-2"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => fetchChainState()}
                  disabled={isLoadingChain}
                  title="Yenile"
                  className="mercury-btn-ghost p-2 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isLoadingChain ? "animate-spin" : ""}`}
                  />
                </button>
              </div>
            )}

            {account ? (
              <div className="flex items-center gap-2.5 rounded-[40px] bg-[#272735] px-4 py-2 text-[13px] text-[#ededf3]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#5266eb]" />
                <span className="font-mono">{shortAddr(account)}</span>
                <span className="text-[#c3c3cc]">·</span>
                <span className="font-mono font-medium">
                  {formatMon(walletBalance, 3)} MON
                </span>
              </div>
            ) : (
              <button
                onClick={() => connectWallet()}
                disabled={busyAction === "connect"}
                className="mercury-btn-primary flex items-center gap-2 px-5 py-2.5 text-[14px] disabled:opacity-60"
              >
                <Wallet className="h-4 w-4" />
                <span>{busyAction === "connect" ? "Bağlanıyor..." : "Cüzdan Bağla"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] space-y-6 px-6 pt-8">
        {/* Wrong Chain Banner */}
        {isWrongChain && (
          <div className="mercury-card flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="flex items-center gap-3 text-[14px] text-[#ededf3]">
              <AlertCircle className="h-4 w-4 text-[#c3c3cc]" />
              <span>İşlem yapmak için MetaMask ağını Monad Testnet (10143) olarak değiştirin.</span>
            </div>
            <button
              onClick={() => connectWallet()}
              className="mercury-btn-primary px-5 py-2 text-[14px]"
            >
              Monad Testnet&apos;e Geç
            </button>
          </div>
        )}

        {/* Quiet Status Notification */}
        {feedback && (
          <div className="animate-fade mercury-card flex flex-wrap items-center justify-between gap-4 px-6 py-4">
            <div className="space-y-0.5">
              <p className="text-[14px] font-medium text-[#ededf3]">{feedback.title}</p>
              <p className="text-[13px] text-[#c3c3cc]">{feedback.detail}</p>
            </div>
            <div className="flex items-center gap-3">
              {feedback.latencyMs !== undefined && (
                <span className="rounded-full bg-[#272735] px-3.5 py-1 font-mono text-[12px] text-[#ededf3]">
                  {feedback.latencyMs} ms
                </span>
              )}
              {feedback.txHash && (
                <a
                  href={`${MONAD_EXPLORER_URL}/tx/${feedback.txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mercury-btn-ghost flex items-center gap-1.5 px-4 py-1.5 text-[12px]"
                >
                  <span>Monadscan</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <button
                onClick={() => setFeedback(null)}
                className="text-[13px] text-[#c3c3cc] hover:text-[#ededf3]"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

        {/* JACKPOT HERO — Flat Graphite Card (#1e1e2a, 12px radius, 32px padding) */}
        <section className="mercury-card p-8">
          <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-center">
            <div className="space-y-3">
              <p className="text-[12px] uppercase tracking-[0.08em] text-[#c3c3cc]">
                3/3 Ortak Jackpot Havuzu
              </p>
              <div className="flex flex-wrap items-baseline gap-5">
                <h1 className="mercury-heading font-mono text-[42px]">
                  {formatMon(
                    customer.userRewardReserve > BigInt(0)
                      ? customer.userRewardReserve
                      : protocolStats.reservedJackpotPool
                  )}{" "}
                  <span className="text-[24px] text-[#c3c3cc]">MON</span>
                </h1>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded-full bg-[#272735] px-4 py-1.5 font-mono text-[13px] text-[#ededf3]">
                    Aktif Kredi: {formatMon(customer.creditBalance)} MON
                  </span>
                  {lastLatencyMs !== null && (
                    <span className="rounded-full bg-[#272735] px-3.5 py-1.5 font-mono text-[12px] text-[#c3c3cc]">
                      Onay: {lastLatencyMs} ms
                    </span>
                  )}
                </div>
              </div>
              <p className="max-w-xl text-[15px] leading-[1.5] text-[#c3c3cc]">
                Üç farklı işletmeden alışveriş yaptığınızda biriken Jackpot havuzunun %67&apos;si anında cüzdanınıza nakit iade, %33&apos;ü ise üç işletmeye hız bonusu olarak otomatik ödenir.
              </p>
            </div>

            {/* Clean Monochrome 3-Step Progression */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { label: "01 Kahveci", idx: 0 },
                { label: "02 Sinema", idx: 1 },
                { label: "03 Restoran", idx: 2 },
              ].map((step) => {
                const done = Number(customer.currentLoopCount) > step.idx;
                const current = Number(customer.currentLoopCount) === step.idx;
                const linkedM = merchants[step.idx];

                return (
                  <React.Fragment key={step.idx}>
                    <button
                      type="button"
                      onClick={() => {
                        if (linkedM) {
                          setSelectedMerchantId(linkedM.id.toString());
                          setActiveTab("pos");
                        }
                      }}
                      className={`flex items-center gap-2 rounded-[40px] px-4 py-2.5 text-[13px] transition ${
                        done
                          ? "bg-[#272735] text-[#ededf3]"
                          : current
                          ? "border border-[#ededf3] text-[#ededf3]"
                          : "border border-white/10 text-[#c3c3cc] hover:border-white/25"
                      }`}
                    >
                      {done && <Check className="h-3.5 w-3.5 text-[#5266eb]" />}
                      <span>{step.label}</span>
                    </button>
                    <ArrowRight className="h-3.5 w-3.5 text-[#70707d]" />
                  </React.Fragment>
                );
              })}

              <div
                className={`rounded-[40px] px-4 py-2.5 text-[13px] font-medium ${
                  Number(customer.currentLoopCount) === 2
                    ? "bg-[#5266eb] text-white"
                    : "bg-[#272735] text-[#ededf3]"
                }`}
              >
                Jackpot · {customer.completedLoops.toString()}x
              </div>
            </div>
          </div>
        </section>

        {/* Contract Setup Card */}
        {!contractAddress && (
          <section className="mercury-card p-8">
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
              <div className="space-y-1">
                <h2 className="mercury-heading text-[24px]">Kontrat Kurulumu</h2>
                <p className="text-[15px] text-[#c3c3cc]">
                  Monad Testnet üzerinde yeni kontrat başlatın veya mevcut adresi bağlayın.
                </p>
              </div>
              <button
                onClick={handleDeployContract}
                disabled={isDeploying}
                className="mercury-btn-primary px-6 py-3 text-[15px] disabled:opacity-60"
              >
                {isDeploying ? "Yükleniyor..." : "Kontratı Yükle"}
              </button>
            </div>
            <div className="mt-6 flex max-w-xl">
              <input
                type="text"
                value={manualAddressInput}
                onChange={(e) => setManualAddressInput(e.target.value)}
                placeholder="Mevcut kontrat adresi (0x...)"
                className="flex-1 rounded-l-[32px] border border-r-0 border-[#ededf3]/30 bg-transparent px-5 py-3 font-mono text-[14px] text-[#ededf3] placeholder:text-[#c3c3cc] focus:border-[#ededf3] focus:outline-none"
              />
              <button
                onClick={handleAttachExistingContract}
                className="mercury-btn-primary rounded-l-none rounded-r-[32px] px-6 py-3 text-[14px]"
              >
                Bağla
              </button>
            </div>
          </section>
        )}

        {contractAddress && (
          <>
            {/* TAB 1: POS & LOOPAI */}
            {activeTab === "pos" && (
              <>
                {merchants.length === 0 ? (
                  <div className="mercury-card p-10 text-center">
                    <h2 className="mercury-heading text-[28px]">
                      Esnaf Koalisyonunu Başlatın
                    </h2>
                    <p className="mx-auto mt-2 max-w-md text-[15px] text-[#c3c3cc]">
                      Kayseri Kahve Evi, Erciyes Sinema ve Meydan Gurme Restoran işletmelerini tek işlemle zincire kaydedin.
                    </p>
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                      <input
                        type="number"
                        step="0.01"
                        min="0.02"
                        value={bootstrapPriceMon}
                        onChange={(e) => setBootstrapPriceMon(e.target.value)}
                        className="w-28 rounded-[32px] border border-[#ededf3]/30 bg-transparent px-4 py-2.5 text-center font-mono text-[14px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                      />
                      <button
                        onClick={handleBootstrapTrio}
                        disabled={busyAction === "bootstrap"}
                        className="mercury-btn-primary px-7 py-3 text-[15px] disabled:opacity-60"
                      >
                        {busyAction === "bootstrap"
                          ? txStage === "wallet"
                            ? "MetaMask onayı bekleniyor..."
                            : "Zincire kaydediliyor..."
                          : "Üçlü Esnaf Ağını Başlat"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-6 lg:grid-cols-12">
                    {/* LEFT 7 COLS: 3 Clean Graphite Cards + LoopAI */}
                    <div className="space-y-6 lg:col-span-7">
                      <div className="grid gap-4 sm:grid-cols-3">
                        {merchants.map((m) => {
                          const isSelected =
                            selectedMerchant?.id.toString() === m.id.toString();
                          const hasCredit = customer.creditBalance > BigInt(0);
                          const isLockedOrigin =
                            hasCredit && customer.lastCreditMerchantId === m.id;
                          const isDiscountReady = hasCredit && !isLockedOrigin;
                          const visitedHere = visitedSet.has(m.id.toString());
                          const isHappyHour = Number(m.poolContributionBps) >= 3500;
                          const mintedPreview =
                            (((m.itemPrice * m.poolContributionBps) / BigInt(10000)) *
                              BigInt(7000)) /
                            BigInt(10000);

                          return (
                            <div
                              key={m.id.toString()}
                              onClick={() => setSelectedMerchantId(m.id.toString())}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") setSelectedMerchantId(m.id.toString());
                              }}
                              className={`mercury-card flex cursor-pointer flex-col justify-between p-6 transition ${
                                isSelected
                                  ? "ring-1 ring-[#ededf3]"
                                  : "hover:bg-[#222230]"
                              }`}
                            >
                              <div className="space-y-4">
                                <div className="flex items-center justify-between">
                                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#272735]">
                                    {getCategoryIcon(m.category)}
                                  </div>
                                  <span className="rounded-full bg-[#272735] px-3 py-1 text-[11px] text-[#c3c3cc]">
                                    {isHappyHour
                                      ? "%40 Kampanya"
                                      : isDiscountReady
                                      ? "İndirim Hazır"
                                      : isLockedOrigin
                                      ? "Kilitli"
                                      : visitedHere
                                      ? "Gidildi"
                                      : m.category}
                                  </span>
                                </div>

                                <div>
                                  <h3 className="mercury-heading text-[18px]">
                                    {m.name}
                                  </h3>
                                  <p className="mt-1 line-clamp-1 text-[13px] text-[#c3c3cc]">
                                    {m.menuItem}
                                  </p>
                                </div>
                              </div>

                              <div className="mt-5 space-y-3 border-t border-white/[0.06] pt-4">
                                <div className="flex items-baseline justify-between">
                                  <span className="font-mono text-[12px] text-[#c3c3cc]">
                                    +{formatMon(mintedPreview)} kredi
                                  </span>
                                  <span className="font-mono text-[15px] font-medium text-[#ededf3]">
                                    {formatMon(m.itemPrice)} MON
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (busyAction !== `hh-${m.id.toString()}`) {
                                      handleToggleHappyHour(m);
                                    }
                                  }}
                                  className={`w-full rounded-[32px] py-1.5 text-[12px] transition ${
                                    isHappyHour
                                      ? "bg-[#ededf3] font-medium text-[#171721]"
                                      : "bg-[#272735] text-[#c3c3cc] hover:text-[#ededf3]"
                                  }`}
                                >
                                  {busyAction === `hh-${m.id.toString()}`
                                    ? "Güncelleniyor..."
                                    : isHappyHour
                                    ? "Boş Saat %40 Aktif (Kapat)"
                                    : "Boş Saat %40 Kampanyası Aç"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Mercury Graphite LoopAI Card with Joined Split Pill Input */}
                      <div className="mercury-card p-7">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="mercury-heading text-[20px]">LoopAI Rota Asistanı</h3>
                            <p className="text-[13px] text-[#c3c3cc]">
                              Doğal dilde gideceğiniz yeri yazın, indirim hesabıyla kasayı hazırlasın.
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {[
                              "Kahveden sonra sinemaya gideyim",
                              "Jackpot için sıradaki durağım?",
                            ].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => handleAskLoopAi(preset)}
                                className="rounded-[40px] bg-[#272735] px-3.5 py-1.5 text-[12px] text-[#c3c3cc] transition hover:text-[#ededf3]"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="mercury-well mt-4 space-y-3 p-5">
                          {aiMessages.length === 0 ? (
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="max-w-md space-y-1">
                                <p className="text-[14px] font-medium text-[#ededf3]">
                                  {defaultAiSuggestion.title}
                                </p>
                                <p className="text-[13px] text-[#c3c3cc]">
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
                                  className="mercury-btn-ghost shrink-0 px-4 py-2 text-[13px]"
                                >
                                  {defaultAiSuggestion.actionLabel}
                                </button>
                              )}
                            </div>
                          ) : (
                            aiMessages.map((msg) =>
                              msg.role === "user" ? (
                                <div key={msg.id} className="flex justify-end">
                                  <span className="rounded-[32px] bg-[#272735] px-4 py-2 text-[13px] text-[#ededf3]">
                                    {msg.text}
                                  </span>
                                </div>
                              ) : (
                                <div
                                  key={msg.id}
                                  className="animate-fade space-y-2 border-l border-[#70707d] pl-4"
                                >
                                  {msg.title && (
                                    <p className="text-[14px] font-medium text-[#ededf3]">
                                      {msg.title}
                                    </p>
                                  )}
                                  <p className="text-[13px] text-[#c3c3cc]">{msg.text}</p>
                                  {(msg.actionMerchantId || msg.actionTab) && (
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
                                      className="mercury-btn-ghost mt-1 inline-flex items-center gap-1.5 px-4 py-1.5 text-[12px]"
                                    >
                                      <span>{msg.actionLabel}</span>
                                      <ArrowRight className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              )
                            )
                          )}

                          {aiThinking && (
                            <p className="text-[12px] text-[#c3c3cc]">
                              Zincir verileri analiz ediliyor...
                            </p>
                          )}
                        </div>

                        {/* Mercury Component #5: Joined Left-Pill Input + Right-Pill Cobalt Submit */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleAskLoopAi(aiInput);
                          }}
                          className="mt-4 flex"
                        >
                          <input
                            type="text"
                            value={aiInput}
                            onChange={(e) => setAiInput(e.target.value)}
                            placeholder="Örn: Kahveden sonra sinemaya gideyim..."
                            className="flex-1 rounded-l-[32px] border border-r-0 border-[#ededf3]/35 bg-transparent px-5 py-3 text-[14px] text-[#ededf3] placeholder:text-[#c3c3cc] focus:border-[#ededf3] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="mercury-btn-primary flex items-center gap-2 rounded-l-none rounded-r-[32px] px-6 py-3 text-[14px]"
                          >
                            <Send className="h-3.5 w-3.5" />
                            <span>Sor</span>
                          </button>
                        </form>
                      </div>

                      {/* Clean Last Receipt Summary */}
                      {lastReceipt && (
                        <div className="animate-fade mercury-card p-6">
                          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                            <span className="text-[13px] font-medium text-[#ededf3]">
                              Son Onaylanan POS Fişi · {lastReceipt.merchantName}
                            </span>
                            <span className="font-mono text-[12px] text-[#c3c3cc]">
                              {lastReceipt.latencyMs} ms
                            </span>
                          </div>
                          <div className="mt-3 grid grid-cols-3 gap-4 font-mono text-[13px]">
                            <div>
                              <p className="font-sans text-[11px] text-[#c3c3cc]">Ödenen</p>
                              <p className="mt-0.5 text-[#ededf3]">{lastReceipt.paidMon} MON</p>
                            </div>
                            <div>
                              <p className="font-sans text-[11px] text-[#c3c3cc]">İndirim</p>
                              <p className="mt-0.5 text-[#ededf3]">-{lastReceipt.savedMon} MON</p>
                            </div>
                            <div>
                              <p className="font-sans text-[11px] text-[#c3c3cc]">Yeni Kredi</p>
                              <p className="mt-0.5 text-[#ededf3]">
                                +{lastReceipt.mintedCreditMon} MON
                              </p>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* RIGHT 5 COLS: CLEAN MERCURY POS CHECKOUT SHEET */}
                    {selectedMerchant && posCalc && (
                      <div className="lg:col-span-5">
                        <div className="mercury-card sticky top-24 p-8">
                          <div className="flex items-center justify-between border-b border-white/[0.06] pb-4">
                            <span className="text-[12px] uppercase tracking-[0.08em] text-[#c3c3cc]">
                              POS Terminali #{selectedMerchant.id.toString().padStart(2, "0")}
                            </span>
                            <span className="rounded-full bg-[#272735] px-3 py-1 text-[11px] text-[#ededf3]">
                              {selectedMerchant.category}
                            </span>
                          </div>

                          <div className="mt-5">
                            <h3 className="mercury-heading text-[28px]">
                              {selectedMerchant.name}
                            </h3>
                            <p className="mt-1 text-[15px] text-[#c3c3cc]">
                              {selectedMerchant.menuItem}
                            </p>
                          </div>

                          <div className="mercury-well mt-6 space-y-3 p-5 text-[14px]">
                            <div className="flex justify-between text-[#c3c3cc]">
                              <span>Etiket fiyatı</span>
                              <span
                                className={`font-mono ${
                                  posCalc.canRedeemHere ? "line-through opacity-60" : "text-[#ededf3]"
                                }`}
                              >
                                {formatMon(selectedMerchant.itemPrice)} MON
                              </span>
                            </div>

                            {posCalc.canRedeemHere && (
                              <div className="flex justify-between text-[#ededf3]">
                                <span>LoopKredi indirimi</span>
                                <span className="font-mono">
                                  -{formatMon(posCalc.discountWei)} MON
                                </span>
                              </div>
                            )}

                            {posCalc.isSameOriginShop && (
                              <div className="flex justify-between text-[13px] text-[#c3c3cc]">
                                <span>Mevcut kredi ({formatMon(customer.creditBalance)} MON)</span>
                                <span>Başka işletmede geçerli</span>
                              </div>
                            )}

                            <div className="flex items-baseline justify-between border-t border-white/[0.08] pt-4">
                              <span className="text-[14px] text-[#c3c3cc]">Ödenecek tutar</span>
                              <span className="mercury-heading font-mono text-[32px]">
                                {formatMon(posCalc.netPayableWei)} MON
                              </span>
                            </div>

                            <div className="space-y-1.5 border-t border-white/[0.06] pt-3 text-[13px] text-[#c3c3cc]">
                              <div className="flex justify-between">
                                <span>İşletmeye anında net ödeme</span>
                                <span className="font-mono text-[#ededf3]">
                                  {formatMon(posCalc.merchantDirectWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>Kazanılacak yeni LoopKredi</span>
                                <span className="font-mono text-[#ededf3]">
                                  +{formatMon(posCalc.nextCreditWei)} MON
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span>3/3 Jackpot havuz katkısı</span>
                                <span className="font-mono text-[#ededf3]">
                                  +{formatMon(posCalc.jackpotAddWei)} MON
                                </span>
                              </div>
                            </div>
                          </div>

                          {posCalc.triggersJackpot && (
                            <p className="mt-4 rounded-[12px] bg-[#272735] px-4 py-3 text-center text-[13px] text-[#ededf3]">
                              3/3 son durak — bu ödemeyle biriken Jackpot anında cüzdanınıza dağılır.
                            </p>
                          )}

                          {/* Primary Cobalt CTA (#5266eb — the sole chromatic anchor on the page) */}
                          <div className="mt-6 space-y-3">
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
                              className="mercury-btn-primary w-full py-3.5 text-[16px] disabled:opacity-60"
                            >
                              {busyAction === `pay-${selectedMerchant.id.toString()}`
                                ? txStage === "wallet"
                                  ? "MetaMask onayı bekleniyor..."
                                  : "Monad ağında onaylanıyor..."
                                : posCalc.canRedeemHere
                                ? `İndirimli Öde · ${formatMon(posCalc.netPayableWei)} MON`
                                : `POS ile Öde · ${formatMon(posCalc.netPayableWei)} MON`}
                            </button>

                            {posCalc.isSameOriginShop && (
                              <button
                                type="button"
                                disabled={
                                  busyAction === `rule-${selectedMerchant.id.toString()}`
                                }
                                onClick={() => handleTestSameShopRule(selectedMerchant)}
                                className="mercury-btn-ghost flex w-full items-center justify-center gap-2 py-2.5 text-[13px]"
                              >
                                <Lock className="h-3.5 w-3.5" />
                                <span>
                                  {busyAction === `rule-${selectedMerchant.id.toString()}`
                                    ? "Kontrat kontrol ediliyor..."
                                    : "Aynı İşletmede Kredi Kuralını Test Et"}
                                </span>
                              </button>
                            )}

                            {sameShopRevertProof?.merchantId ===
                              selectedMerchant.id.toString() && (
                              <div className="animate-fade mercury-well p-4 text-[12px] text-[#c3c3cc]">
                                <p className="font-medium text-[#ededf3]">
                                  Kontrat kuralı devrede (Revert):
                                </p>
                                <p className="mt-1 font-mono">{sameShopRevertProof.reason}</p>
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

            {/* TAB 2: TRANSFER & REGISTER */}
            {activeTab === "network" && (
              <div className="grid gap-6 md:grid-cols-2">
                <form
                  onSubmit={handleGiftCredit}
                  className="mercury-card flex flex-col justify-between p-8"
                >
                  <div className="space-y-4">
                    <h3 className="mercury-heading text-[24px]">Krediyi Arkadaşına Devret</h3>
                    <p className="text-[15px] text-[#c3c3cc]">
                      Kullanmadığınız aktif LoopKredi bakiyesini başka bir cüzdana ücretsiz aktarın.
                    </p>

                    <div className="mercury-well p-4 text-[14px]">
                      <span className="text-[#c3c3cc]">Aktarılabilir bakiye: </span>
                      <span className="font-mono font-medium text-[#ededf3]">
                        {formatMon(customer.creditBalance)} MON
                      </span>
                    </div>

                    <div>
                      <label className="mb-2 block text-[13px] text-[#c3c3cc]">
                        Alıcı Cüzdan Adresi
                      </label>
                      <input
                        type="text"
                        required
                        value={friendAddress}
                        onChange={(e) => setFriendAddress(e.target.value)}
                        className="w-full rounded-[32px] border border-[#ededf3]/30 bg-transparent px-5 py-3 font-mono text-[13px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busyAction === "gift" || customer.creditBalance <= BigInt(0)
                    }
                    className="mercury-btn-primary mt-6 w-full py-3.5 text-[15px] disabled:opacity-40"
                  >
                    {busyAction === "gift"
                      ? "Gönderiliyor..."
                      : `Krediyi Gönder · ${formatMon(customer.creditBalance)} MON`}
                  </button>
                </form>

                <form
                  onSubmit={handleRegisterMerchant}
                  className="mercury-card flex flex-col justify-between p-8"
                >
                  <div className="space-y-4">
                    <h3 className="mercury-heading text-[24px]">Yeni İşletme Kaydı</h3>
                    <p className="text-[15px] text-[#c3c3cc]">
                      Koalisyon havuzuna izinsiz yeni bir yerel işletme ekleyin.
                    </p>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-[12px] text-[#c3c3cc]">
                          İşletme Adı
                        </label>
                        <input
                          type="text"
                          required
                          value={newMName}
                          onChange={(e) => setNewMName(e.target.value)}
                          className="w-full rounded-[32px] border border-[#ededf3]/30 bg-transparent px-4 py-2.5 text-[13px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-[12px] text-[#c3c3cc]">
                          Kategori
                        </label>
                        <input
                          type="text"
                          required
                          value={newMCat}
                          onChange={(e) => setNewMCat(e.target.value)}
                          className="w-full rounded-[32px] border border-[#ededf3]/30 bg-transparent px-4 py-2.5 text-[13px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1.5 block text-[12px] text-[#c3c3cc]">
                          Menü / Ürün
                        </label>
                        <input
                          type="text"
                          required
                          value={newMItem}
                          onChange={(e) => setNewMItem(e.target.value)}
                          className="w-full rounded-[32px] border border-[#ededf3]/30 bg-transparent px-4 py-2.5 text-[13px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-[12px] text-[#c3c3cc]">
                          Fiyat (MON)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={newMPrice}
                          onChange={(e) => setNewMPrice(e.target.value)}
                          className="w-full rounded-[32px] border border-[#ededf3]/30 bg-transparent px-4 py-2.5 font-mono text-[13px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-[12px] text-[#c3c3cc]">
                          Havuz Payı (%)
                        </label>
                        <input
                          type="number"
                          min="5"
                          max="50"
                          required
                          value={newMContribPct}
                          onChange={(e) => setNewMContribPct(e.target.value)}
                          className="w-full rounded-[32px] border border-[#ededf3]/30 bg-transparent px-4 py-2.5 font-mono text-[13px] text-[#ededf3] focus:border-[#ededf3] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyAction === "registerMerchant"}
                    className="mercury-btn-ghost mt-6 flex w-full items-center justify-center gap-2 py-3.5 text-[15px] disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    <span>
                      {busyAction === "registerMerchant"
                        ? "Kaydediliyor..."
                        : "İşletmeyi Zincire Ekle"}
                    </span>
                  </button>
                </form>
              </div>
            )}

            {/* TAB 3: MERCHANT TREASURIES & ACTIVITY */}
            {activeTab === "analytics" && (
              <div className="grid gap-6 lg:grid-cols-12">
                <div className="mercury-card space-y-4 p-8 lg:col-span-7">
                  <div className="flex items-baseline justify-between">
                    <h3 className="mercury-heading text-[24px]">Esnaf Gelir Tablosu</h3>
                    <span className="font-mono text-[13px] text-[#c3c3cc]">
                      Toplam Ciro: {formatMon(protocolStats.totalVolumeSettled)} MON
                    </span>
                  </div>

                  <div className="space-y-3">
                    {merchants.map((m) => (
                      <div key={m.id.toString()} className="mercury-well p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-[16px] font-medium text-[#ededf3]">
                              {m.name}{" "}
                              <span className="text-[13px] font-normal text-[#c3c3cc]">
                                · {m.category}
                              </span>
                            </p>
                            <p className="font-mono text-[12px] text-[#c3c3cc]">
                              {shortAddr(m.wallet)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono text-[18px] font-medium text-[#ededf3]">
                              {formatMon(m.directRevenueEarned + m.bonusRevenueEarned)} MON
                            </p>
                            <p className="text-[12px] text-[#c3c3cc]">Net Kazanç</p>
                          </div>
                        </div>

                        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-3 text-[12px] text-[#c3c3cc]">
                          <div>
                            Satış: <span className="text-[#ededf3]">{m.totalSalesCount.toString()}</span>
                          </div>
                          <div>
                            Ağdan Gelen:{" "}
                            <span className="text-[#ededf3]">{m.loopTrafficCount.toString()}</span>
                          </div>
                          <div>
                            Jackpot Bonusu:{" "}
                            <span className="font-mono text-[#ededf3]">
                              +{formatMon(m.bonusRevenueEarned)} MON
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mercury-card space-y-4 p-8 lg:col-span-5">
                  <h3 className="mercury-heading text-[24px]">Zincir Akışı</h3>
                  {activities.length === 0 ? (
                    <p className="text-[14px] text-[#c3c3cc]">Henüz işlem kaydı yok.</p>
                  ) : (
                    <div className="space-y-3">
                      {activities.map((act) => {
                        const m = merchantMap[act.merchantId.toString()];
                        return (
                          <div
                            key={act.id.toString()}
                            className="mercury-well p-4 text-[13px]"
                          >
                            <div className="flex justify-between">
                              <span className="font-medium text-[#ededf3]">
                                {m?.name || `İşletme #${act.merchantId.toString()}`}
                              </span>
                              <span className="font-mono text-[12px] text-[#c3c3cc]">
                                {shortAddr(act.customer)}
                              </span>
                            </div>
                            <p className="mt-1 font-mono text-[12px] text-[#c3c3cc]">
                              Ödenen: {formatMon(act.cashPaid)} MON
                              {act.creditUsed > BigInt(0) &&
                                ` (-${formatMon(act.creditUsed)} indirim)`}
                            </p>
                            {act.jackpotPaid > BigInt(0) && (
                              <p className="mt-2 text-[12px] font-medium text-[#ededf3]">
                                3/3 Jackpot ödülü: +{formatMon(act.jackpotPaid)} MON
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
