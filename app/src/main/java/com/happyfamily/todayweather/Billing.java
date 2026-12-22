package com.happyfamily.todayweather;

import android.app.Activity;

import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;

import java.util.Collections;
import java.util.List;

/** Play 인앱결제: pro_unlock(일회성, 평생) 구매·복원 */
final class Billing {
    interface Listener {
        void onProChanged(boolean pro, String why);
        void onError(String msg);
    }

    private final Activity act;
    private final Listener listener;
    private final BillingClient client;
    private ProductDetails details;
    private boolean ready = false;
    private Runnable pending;

    Billing(Activity act, Listener l) {
        this.act = act;
        this.listener = l;
        client = BillingClient.newBuilder(act)
                .setListener(this::onPurchasesUpdated)
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .enableAutoServiceReconnection()
                .build();
        connect();
    }

    private void connect() {
        client.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(BillingResult r) {
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    ready = true;
                    loadDetails();
                    query("sync");
                    if (pending != null) { Runnable p = pending; pending = null; p.run(); }
                }
            }

            @Override
            public void onBillingServiceDisconnected() { ready = false; }
        });
    }

    private void loadDetails() {
        QueryProductDetailsParams p = QueryProductDetailsParams.newBuilder()
                .setProductList(Collections.singletonList(QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(Pro.PRODUCT_ID).setProductType(BillingClient.ProductType.INAPP).build()))
                .build();
        client.queryProductDetailsAsync(p, (r, result) -> {
            List<ProductDetails> list = result.getProductDetailsList();
            if (r.getResponseCode() == BillingClient.BillingResponseCode.OK && list != null && !list.isEmpty()) details = list.get(0);
        });
    }

    void buy() {
        if (!ready) { pending = this::buy; connect(); return; }
        if (details == null) {
            loadDetails();
            listener.onError("상품 정보를 불러오는 중이에요. 잠시 후 다시 눌러 주세요.");
            return;
        }
        BillingFlowParams.ProductDetailsParams pdp = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details).build();
        BillingResult r = client.launchBillingFlow(act, BillingFlowParams.newBuilder().setProductDetailsParamsList(Collections.singletonList(pdp)).build());
        if (r.getResponseCode() == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) query("restore");
        else if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) listener.onError("결제 창을 열지 못했어요. 잠시 후 다시 시도해 주세요.");
    }

    void restore() {
        if (!ready) { pending = () -> query("restore"); connect(); return; }
        query("restore");
    }

    /** why: sync(앱 시작 시 확인) / restore(사용자가 복원) */
    private void query(String why) {
        client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (r, purchases) -> {
            if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                if ("restore".equals(why)) act.runOnUiThread(() -> listener.onError("구매 내역을 확인하지 못했어요. 인터넷 연결을 확인해 주세요."));
                return; // 확인 실패 시 저장된 상태 유지
            }
            boolean owned = false;
            for (Purchase p : purchases) {
                if (p.getProducts().contains(Pro.PRODUCT_ID) && p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                    owned = true;
                    ack(p);
                }
            }
            final boolean o = owned;
            act.runOnUiThread(() -> {
                Pro.set(act, o);
                listener.onProChanged(o, why);
            });
        });
    }

    private void onPurchasesUpdated(BillingResult r, List<Purchase> purchases) {
        int code = r.getResponseCode();
        if (code == BillingClient.BillingResponseCode.OK && purchases != null) {
            for (Purchase p : purchases) {
                if (!p.getProducts().contains(Pro.PRODUCT_ID)) continue;
                if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                    ack(p);
                    act.runOnUiThread(() -> { Pro.set(act, true); listener.onProChanged(true, "buy"); });
                } else if (p.getPurchaseState() == Purchase.PurchaseState.PENDING) {
                    act.runOnUiThread(() -> listener.onError("결제가 승인되면 PRO가 열려요."));
                }
            }
        } else if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) {
            query("restore");
        } else if (code != BillingClient.BillingResponseCode.USER_CANCELED) {
            act.runOnUiThread(() -> listener.onError("결제가 완료되지 않았어요."));
        }
    }

    private void ack(Purchase p) {
        if (p.isAcknowledged()) return;
        client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(p.getPurchaseToken()).build(), r -> {});
    }

    void end() { try { client.endConnection(); } catch (Exception ignored) {} }
}
