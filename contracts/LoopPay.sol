// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title LoopPay
 * @notice Cross-Merchant Coalition Liquidity & Circular Spend-Forward Protocol on Monad.
 *         Independent local businesses (Coffee Shop, Cinema, Restaurant) pool a slice of each
 *         sale into a trustless shared vault:
 *         - Customers unlock 1-to-1 MON-backed LoopCredit usable ONLY at OTHER coalition merchants
 *           (same-merchant redemption reverts on-chain, guaranteeing real cross-merchant foot traffic).
 *         - Completing a 3-distinct-merchant loop ("3/3 Tam Tur") atomically pays out an instant MON
 *           Loop Jackpot Cashback to the customer AND a Velocity Bonus to all 3 visited merchants!
 *         - Active LoopCredit can also be beamed to a friend (`giftCredit`), bringing new customers in.
 */
contract LoopPay {
    bool private _locked;

    modifier nonReentrant() {
        require(!_locked, "Reentrancy engellendi");
        _locked = true;
        _;
        _locked = false;
    }

    uint256 public constant BPS_DENOMINATOR = 10000;
    uint256 public constant CREDIT_SHARE_OF_CONTRIB_BPS = 7000; // 70% backs 1:1 next-shop credit, 30% funds 3/3 Loop Jackpot
    uint256 public constant LOOP_TARGET_STOPS = 3;

    struct Merchant {
        uint256 id;
        string name;
        string category;
        string menuItem;
        address wallet;
        uint256 itemPrice;           // Standard checkout item price in wei (MON)
        uint256 poolContributionBps; // e.g. 2500 = 25% goes to Loop Coalition Pool (75% instant to merchant)
        uint256 totalSalesCount;
        uint256 directRevenueEarned; // Instant MON settled directly to merchant
        uint256 loopTrafficCount;    // Customers brought in via another merchant's LoopCredit
        uint256 bonusRevenueEarned;  // Extra MON earned when customers finish a 3/3 loop
        bool active;
    }

    struct CustomerState {
        uint256 creditBalance;           // 1-to-1 MON-backed credit spendable at OTHER merchants
        uint256 lastCreditMerchantId;    // Merchant where current credit was minted (cannot spend there!)
        uint256 currentLoopCount;        // 0, 1, or 2 stops in active 3-stop cycle (resets on 3/3 payout)
        uint256[3] currentLoopMerchants; // Merchant IDs visited in current cycle (must be distinct)
        uint256 userRewardReserve;       // Accumulated jackpot reserve tied to this user's active loop steps
        uint256 completedLoops;          // Total 3/3 full loops completed
        uint256 totalDiscountSaved;      // Total MON saved at checkout via LoopCredit
        uint256 totalCashbackEarned;     // Total MON jackpot cashback received on 3/3 completion
        uint256 totalCheckouts;
    }

    struct ActivityItem {
        uint256 id;
        address customer;
        uint256 merchantId;
        uint256 cashPaid;
        uint256 creditUsed;
        uint256 creditMinted;
        uint256 loopStepAfter;
        uint256 jackpotPaid;
        uint256 timestamp;
    }

    struct LoopPayoutPlan {
        uint256 stepForEvent;
        uint256 customerJackpot;
        uint256 eachMerchantBonus;
        address[3] bonusWallets;
    }

    uint256 public merchantCount;
    uint256 public activityCount;
    address public coalitionAdmin;

    uint256 public reservedCreditPool;
    uint256 public reservedJackpotPool;
    uint256 public totalVolumeSettled;
    uint256 public totalCrossMerchantVisits;
    uint256 public totalFullLoopsCompleted;

    mapping(uint256 => Merchant) private _merchants;
    mapping(address => CustomerState) private _customers;
    mapping(uint256 => ActivityItem) private _activities;

    event MerchantRegistered(
        uint256 indexed merchantId,
        string name,
        string category,
        address indexed wallet,
        uint256 itemPrice,
        uint256 poolContributionBps
    );

    event CheckoutCompleted(
        uint256 indexed activityId,
        address indexed customer,
        uint256 indexed merchantId,
        uint256 cashPaid,
        uint256 creditUsed,
        uint256 creditMinted,
        uint256 loopStep
    );

    event FullLoopCompleted(
        address indexed customer,
        uint256 customerCashback,
        uint256 merchantVelocityBonusEach,
        uint256 totalLoopsByCustomer
    );

    event CreditGifted(
        address indexed from,
        address indexed to,
        uint256 amount,
        uint256 sourceMerchantId
    );

    event MerchantPoolRateUpdated(
        uint256 indexed merchantId,
        uint256 oldBps,
        uint256 newBps,
        address indexed updatedBy
    );

    constructor() {
        coalitionAdmin = msg.sender;
    }

    function registerMerchant(
        string calldata name,
        string calldata category,
        string calldata menuItem,
        address wallet,
        uint256 itemPrice,
        uint256 poolContributionBps
    ) external returns (uint256 merchantId) {
        merchantId = _createMerchant(
            name,
            category,
            menuItem,
            wallet,
            itemPrice,
            poolContributionBps
        );
    }

    function bootstrapKayseriTrio(
        address coffeeWallet,
        address cinemaWallet,
        address restaurantWallet,
        uint256 basePriceWei
    ) external {
        require(merchantCount == 0, "Baslangic esnaflari zaten olusturuldu");
        require(basePriceWei > 0, "Fiyat 0 olamaz");

        _createMerchant(
            "Kayseri Kahve Evi",
            "Kahveci",
            "Nitelikli Filtre Kahve & Kruvasan",
            coffeeWallet,
            basePriceWei,
            2500
        );

        _createMerchant(
            "Erciyes Sinema",
            "Sinema",
            "IMAX Sinema Bileti & Misir",
            cinemaWallet,
            basePriceWei,
            2500
        );

        _createMerchant(
            "Meydan Gurme Restoran",
            "Restoran",
            "Ozel Burger & Icecek Menusu",
            restaurantWallet,
            basePriceWei,
            2500
        );
    }

    function payAtMerchant(
        uint256 merchantId,
        bool useLoopCredit
    ) external payable nonReentrant {
        Merchant storage m = _merchants[merchantId];
        require(m.id != 0 && m.active, "Esnaf bulunamadi veya pasif");

        CustomerState storage c = _customers[msg.sender];

        uint256 creditToUse = _computeAndValidateCredit(c, m, merchantId, useLoopCredit);
        require(msg.value == m.itemPrice - creditToUse, "Gonderilen MON tutari odenecek tutarla uyusmuyor");

        uint256 poolContrib = (m.itemPrice * m.poolContributionBps) / BPS_DENOMINATOR;
        uint256 merchantDirectPayout = m.itemPrice - poolContrib;
        uint256 newCreditMinted = (poolContrib * CREDIT_SHARE_OF_CONTRIB_BPS) / BPS_DENOMINATOR;

        // Effects FIRST (CEI)
        _applyCreditAndStats(
            c,
            m,
            merchantId,
            creditToUse,
            newCreditMinted,
            poolContrib - newCreditMinted,
            merchantDirectPayout
        );

        LoopPayoutPlan memory plan = _advanceLoopProgress(c, merchantId);

        _recordActivity(
            msg.sender,
            merchantId,
            msg.value,
            creditToUse,
            newCreditMinted,
            plan.stepForEvent,
            plan.customerJackpot
        );

        // Interactions LAST (CEI)
        (bool okMerchant, ) = payable(m.wallet).call{value: merchantDirectPayout}("");
        require(okMerchant, "Esnaf odeme aktarimi basarisiz");

        if (plan.customerJackpot > 0) {
            _executeLoopJackpotPayouts(msg.sender, plan, c.completedLoops);
        }

        emit CheckoutCompleted(
            activityCount,
            msg.sender,
            merchantId,
            msg.value,
            creditToUse,
            newCreditMinted,
            plan.stepForEvent
        );
    }

    function giftCredit(address friend, uint256 amount) external {
        require(friend != address(0) && friend != msg.sender, "Gecersiz alici adresi");
        CustomerState storage sender = _customers[msg.sender];
        require(amount > 0 && sender.creditBalance >= amount, "Yetersiz LoopKredi bakiyesi");

        uint256 originId = sender.lastCreditMerchantId;
        CustomerState storage receiver = _customers[friend];

        sender.creditBalance -= amount;
        if (sender.creditBalance == 0) {
            sender.lastCreditMerchantId = 0;
        }

        receiver.creditBalance += amount;
        receiver.lastCreditMerchantId = originId;

        emit CreditGifted(msg.sender, friend, amount, originId);
    }

    /**
     * @notice Dynamic Happy-Hour / Demand Magnet mechanism:
     *         When a shop has empty tables/seats, the merchant can boost their `poolContributionBps`
     *         (e.g. from 25% -> 40%) on-chain so customers earn higher LoopCredit and LoopAI
     *         automatically routes coalition traffic to their shop!
     */
    function updateMerchantPoolRate(
        uint256 merchantId,
        uint256 newPoolContributionBps
    ) external {
        Merchant storage m = _merchants[merchantId];
        require(m.id != 0 && m.active, "Esnaf bulunamadi");
        require(
            msg.sender == m.wallet || msg.sender == coalitionAdmin,
            "Sadece isletme sahibi orani guncelleyebilir"
        );
        require(
            newPoolContributionBps >= 500 && newPoolContributionBps <= 5000,
            "Havuz orani %5 ile %50 arasinda olmalidir"
        );

        uint256 oldBps = m.poolContributionBps;
        m.poolContributionBps = newPoolContributionBps;

        emit MerchantPoolRateUpdated(merchantId, oldBps, newPoolContributionBps, msg.sender);
    }

    // -------------------------
    // View Functions for UI
    // -------------------------

    function getQuote(
        address customerAddr,
        uint256 merchantId,
        bool useLoopCredit
    )
        external
        view
        returns (
            uint256 cashRequired,
            uint256 discountApplied,
            uint256 creditToMint,
            bool canRedeemCredit,
            string memory creditNote
        )
    {
        Merchant storage m = _merchants[merchantId];
        if (m.id == 0 || !m.active) {
            return (0, 0, 0, false, "Esnaf bulunamadi");
        }

        CustomerState storage c = _customers[customerAddr];
        uint256 poolContrib = (m.itemPrice * m.poolContributionBps) / BPS_DENOMINATOR;
        creditToMint = (poolContrib * CREDIT_SHARE_OF_CONTRIB_BPS) / BPS_DENOMINATOR;

        if (c.creditBalance == 0) {
            return (m.itemPrice, 0, creditToMint, false, "Aktif LoopKredi yok (Ilk harcama ile kazanilir)");
        }

        if (c.lastCreditMerchantId == merchantId) {
            return (
                m.itemPrice,
                0,
                creditToMint,
                false,
                "Bu kredi bu esnafta kazanildi; indirim icin baska esnafa gidin"
            );
        }

        uint256 maxRedeemable = m.itemPrice / 2;
        uint256 redeemable = c.creditBalance > maxRedeemable ? maxRedeemable : c.creditBalance;

        if (useLoopCredit) {
            return (
                m.itemPrice - redeemable,
                redeemable,
                creditToMint,
                true,
                "LoopKredi indirimi hazir!"
            );
        }
        return (m.itemPrice, 0, creditToMint, true, "Kullanilabilir LoopKredi mevcut");
    }

    function getAllMerchants() external view returns (Merchant[] memory list) {
        list = new Merchant[](merchantCount);
        for (uint256 i = 1; i <= merchantCount; i++) {
            list[i - 1] = _merchants[i];
        }
    }

    function getCustomerState(
        address customerAddr
    )
        external
        view
        returns (
            uint256 creditBalance,
            uint256 lastCreditMerchantId,
            uint256 currentLoopCount,
            uint256[3] memory currentLoopMerchants,
            uint256 userRewardReserve,
            uint256 completedLoops,
            uint256 totalDiscountSaved,
            uint256 totalCashbackEarned,
            uint256 totalCheckouts
        )
    {
        CustomerState storage c = _customers[customerAddr];
        return (
            c.creditBalance,
            c.lastCreditMerchantId,
            c.currentLoopCount,
            c.currentLoopMerchants,
            c.userRewardReserve,
            c.completedLoops,
            c.totalDiscountSaved,
            c.totalCashbackEarned,
            c.totalCheckouts
        );
    }

    function getRecentActivities(uint256 limit) external view returns (ActivityItem[] memory) {
        uint256 count = activityCount < limit ? activityCount : limit;
        ActivityItem[] memory list = new ActivityItem[](count);
        for (uint256 i = 0; i < count; i++) {
            list[i] = _activities[activityCount - i];
        }
        return list;
    }

    // -------------------------
    // Internal Helpers
    // -------------------------

    function _computeAndValidateCredit(
        CustomerState storage c,
        Merchant storage m,
        uint256 merchantId,
        bool useLoopCredit
    ) internal view returns (uint256 creditToUse) {
        if (!useLoopCredit) {
            return 0;
        }
        require(c.creditBalance > 0, "Kullanilabilir LoopKredi bakiyeniz yok");
        require(
            c.lastCreditMerchantId != merchantId,
            "LoopPay Kurali: Kazandiginiz krediyi ayni esnafta kullanamazsiniz! Agdaki baska bir esnafa gidin."
        );
        uint256 maxRedeemable = m.itemPrice / 2;
        creditToUse = c.creditBalance > maxRedeemable ? maxRedeemable : c.creditBalance;
        require(reservedCreditPool >= creditToUse, "Havuz kredi karsiligi yetersiz");
    }

    function _applyCreditAndStats(
        CustomerState storage c,
        Merchant storage m,
        uint256 merchantId,
        uint256 creditToUse,
        uint256 newCreditMinted,
        uint256 newJackpotPiece,
        uint256 merchantDirectPayout
    ) internal {
        if (creditToUse > 0) {
            c.creditBalance -= creditToUse;
            reservedCreditPool -= creditToUse;
            c.totalDiscountSaved += creditToUse;
            m.loopTrafficCount += 1;
            totalCrossMerchantVisits += 1;
        }

        c.creditBalance += newCreditMinted;
        c.lastCreditMerchantId = merchantId;
        reservedCreditPool += newCreditMinted;

        c.userRewardReserve += newJackpotPiece;
        reservedJackpotPool += newJackpotPiece;

        m.totalSalesCount += 1;
        m.directRevenueEarned += merchantDirectPayout;
        c.totalCheckouts += 1;
        totalVolumeSettled += m.itemPrice;
    }

    function _advanceLoopProgress(
        CustomerState storage c,
        uint256 merchantId
    ) internal returns (LoopPayoutPlan memory plan) {
        bool alreadyVisited = false;
        for (uint256 i = 0; i < c.currentLoopCount; i++) {
            if (c.currentLoopMerchants[i] == merchantId) {
                alreadyVisited = true;
                break;
            }
        }

        if (!alreadyVisited) {
            c.currentLoopMerchants[c.currentLoopCount] = merchantId;
            c.currentLoopCount += 1;
        }

        plan.stepForEvent = c.currentLoopCount;

        if (c.currentLoopCount == LOOP_TARGET_STOPS) {
            uint256 loopPot = c.userRewardReserve;
            if (loopPot > reservedJackpotPool) {
                loopPot = reservedJackpotPool;
            }

            plan.eachMerchantBonus = loopPot / 9;
            uint256 totalMerchantBonuses = plan.eachMerchantBonus * 3;
            plan.customerJackpot = loopPot - totalMerchantBonuses;

            for (uint256 i = 0; i < 3; i++) {
                uint256 mId = c.currentLoopMerchants[i];
                Merchant storage visitedM = _merchants[mId];
                visitedM.bonusRevenueEarned += plan.eachMerchantBonus;
                plan.bonusWallets[i] = visitedM.wallet;
                c.currentLoopMerchants[i] = 0;
            }

            reservedJackpotPool -= loopPot;
            c.userRewardReserve = 0;
            c.currentLoopCount = 0;
            c.completedLoops += 1;
            c.totalCashbackEarned += plan.customerJackpot;
            totalFullLoopsCompleted += 1;
        }
    }

    function _recordActivity(
        address customer,
        uint256 merchantId,
        uint256 cashPaid,
        uint256 creditUsed,
        uint256 creditMinted,
        uint256 loopStepAfter,
        uint256 jackpotPaid
    ) internal {
        uint256 actId = ++activityCount;
        ActivityItem storage act = _activities[actId];
        act.id = actId;
        act.customer = customer;
        act.merchantId = merchantId;
        act.cashPaid = cashPaid;
        act.creditUsed = creditUsed;
        act.creditMinted = creditMinted;
        act.loopStepAfter = loopStepAfter;
        act.jackpotPaid = jackpotPaid;
        act.timestamp = block.timestamp;
    }

    function _executeLoopJackpotPayouts(
        address customer,
        LoopPayoutPlan memory plan,
        uint256 completedLoops
    ) internal {
        (bool okCust, ) = payable(customer).call{value: plan.customerJackpot}("");
        require(okCust, "Musteri tam tur odulu aktarimi basarisiz");

        for (uint256 i = 0; i < 3; i++) {
            if (plan.eachMerchantBonus > 0 && plan.bonusWallets[i] != address(0)) {
                (bool okBonus, ) = payable(plan.bonusWallets[i]).call{value: plan.eachMerchantBonus}("");
                require(okBonus, "Esnaf bonus aktarimi basarisiz");
            }
        }

        emit FullLoopCompleted(
            customer,
            plan.customerJackpot,
            plan.eachMerchantBonus,
            completedLoops
        );
    }

    function _createMerchant(
        string memory name,
        string memory category,
        string memory menuItem,
        address wallet,
        uint256 itemPrice,
        uint256 poolContributionBps
    ) internal returns (uint256 merchantId) {
        require(bytes(name).length > 0, "Esnaf adi bos olamaz");
        require(wallet != address(0), "Gecersiz cuzdan adresi");
        require(itemPrice > 0, "Urun fiyati 0 olamaz");
        require(
            poolContributionBps >= 500 && poolContributionBps <= 5000,
            "Havuz katki orani %5 ile %50 arasinda olmalidir"
        );

        merchantId = ++merchantCount;
        Merchant storage m = _merchants[merchantId];
        m.id = merchantId;
        m.name = name;
        m.category = category;
        m.menuItem = menuItem;
        m.wallet = wallet;
        m.itemPrice = itemPrice;
        m.poolContributionBps = poolContributionBps;
        m.active = true;

        emit MerchantRegistered(merchantId, name, category, wallet, itemPrice, poolContributionBps);
    }
}
