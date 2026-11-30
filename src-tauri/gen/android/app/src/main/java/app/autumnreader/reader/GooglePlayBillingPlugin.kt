// Stable source for the Tauri-generated Android project. The release preparation
// script copies this file into gen/android after every `tauri android init`.
package app.autumnreader.reader

import android.app.Activity
import android.content.Intent
import android.net.Uri
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class PlayPurchaseArgs {
  lateinit var basePlanId: String
  lateinit var obfuscatedAccountId: String
  var oldPurchaseToken: String? = null
}

@TauriPlugin
class GooglePlayBillingPlugin(private val activity: Activity) : Plugin(activity) {
  private val productId = "autumn_pro"
  private var client: BillingClient? = null
  private var product: ProductDetails? = null
  private var purchaseInvoke: Invoke? = null

  private val purchaseListener = PurchasesUpdatedListener { result, purchases ->
    val pending = purchaseInvoke
    purchaseInvoke = null
    if (pending == null) return@PurchasesUpdatedListener
    if (result.responseCode == BillingClient.BillingResponseCode.OK) {
      pending.resolve(JSObject().apply { put("purchases", JSONArray().apply { purchases.orEmpty().forEach { put(purchaseJson(it)) } }) })
    } else if (result.responseCode == BillingClient.BillingResponseCode.USER_CANCELED) {
      pending.resolve(JSObject().apply { put("cancelled", true) })
    } else {
      pending.reject("PLAY_${result.responseCode}", result.debugMessage.take(180))
    }
  }

  private fun billingClient(): BillingClient = client ?: BillingClient.newBuilder(activity)
    .setListener(purchaseListener)
    .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
    .enableAutoServiceReconnection()
    .build().also { client = it }

  private fun connect(done: (BillingClient, Boolean) -> Unit) {
    val billing = billingClient()
    if (billing.isReady) { done(billing, true); return }
    billing.startConnection(object : BillingClientStateListener {
      override fun onBillingSetupFinished(result: com.android.billingclient.api.BillingResult) {
        done(billing, result.responseCode == BillingClient.BillingResponseCode.OK)
      }
      override fun onBillingServiceDisconnected() { /* PBL auto-reconnects; next call retries. */ }
    })
  }

  private fun queryProduct(done: (BillingClient, Boolean) -> Unit) {
    connect { billing, connected ->
      if (!connected) { done(billing, false); return@connect }
      val params = QueryProductDetailsParams.newBuilder().setProductList(listOf(
        QueryProductDetailsParams.Product.newBuilder().setProductId(productId)
          .setProductType(BillingClient.ProductType.SUBS).build()
      )).build()
      billing.queryProductDetailsAsync(params) { result, products ->
        product = if (result.responseCode == BillingClient.BillingResponseCode.OK) products.productDetailsList.firstOrNull() else null
        done(billing, result.responseCode == BillingClient.BillingResponseCode.OK && product != null)
      }
    }
  }

  @Command
  fun initialize(invoke: Invoke) {
    queryProduct { _, ok -> invoke.resolve(JSObject().apply { put("available", ok) }) }
  }

  @Command
  fun querySubscriptions(invoke: Invoke) {
    queryProduct { _, ok ->
      val details = product
      if (!ok || details == null) { invoke.resolve(JSObject().apply { put("available", false); put("offers", JSONArray()) }); return@queryProduct }
      val offers = JSONArray()
      details.subscriptionOfferDetails.orEmpty().forEach { offer ->
        val phases = JSONArray()
        offer.pricingPhases.pricingPhaseList.forEach { phase -> phases.put(JSONObject().apply {
          put("formattedPrice", phase.formattedPrice); put("currencyCode", phase.priceCurrencyCode)
          put("priceAmountMicros", phase.priceAmountMicros); put("billingPeriod", phase.billingPeriod)
          put("recurrenceMode", phase.recurrenceMode); put("billingCycleCount", phase.billingCycleCount)
        }) }
        offers.put(JSONObject().apply {
          put("productId", details.productId); put("basePlanId", offer.basePlanId)
          put("offerId", offer.offerId); put("offerToken", offer.offerToken); put("pricingPhases", phases)
        })
      }
      invoke.resolve(JSObject().apply { put("available", true); put("title", details.title); put("description", details.description); put("offers", offers) })
    }
  }

  @Command
  fun queryPurchases(invoke: Invoke) {
    connect { billing, connected ->
      if (!connected) { invoke.resolve(JSObject().apply { put("available", false); put("purchases", JSONArray()) }); return@connect }
      billing.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build()) { result, purchases ->
        invoke.resolve(JSObject().apply {
          put("available", result.responseCode == BillingClient.BillingResponseCode.OK)
          put("purchases", JSONArray().apply { purchases.orEmpty().forEach { put(purchaseJson(it)) } })
        })
      }
    }
  }

  @Command
  fun purchase(invoke: Invoke) {
    val args = invoke.parseArgs(PlayPurchaseArgs::class.java)
    if (args.basePlanId !in listOf("monthly", "annual") || args.obfuscatedAccountId.length !in 20..64) {
      invoke.reject("PLAY_INVALID_PURCHASE_REQUEST"); return
    }
    queryProduct { billing, ok ->
      val details = product
      val offer = details?.subscriptionOfferDetails.orEmpty().firstOrNull { it.basePlanId == args.basePlanId }
      if (!ok || details == null || offer == null) { invoke.reject("PLAY_OFFER_UNAVAILABLE"); return@queryProduct }
      if (purchaseInvoke != null) { invoke.reject("PLAY_PURCHASE_IN_PROGRESS"); return@queryProduct }
      val productParams = BillingFlowParams.ProductDetailsParams.newBuilder()
        .setProductDetails(details).setOfferToken(offer.offerToken)
      val builder = BillingFlowParams.newBuilder().setObfuscatedAccountId(args.obfuscatedAccountId)
      val oldToken = args.oldPurchaseToken
      if (!oldToken.isNullOrBlank()) {
        val replacement = BillingFlowParams.ProductDetailsParams.SubscriptionProductReplacementParams
          .newBuilder().setOldProductId(productId)
          .setReplacementMode(BillingFlowParams.ProductDetailsParams.SubscriptionProductReplacementParams.ReplacementMode.WITHOUT_PRORATION)
          .build()
        productParams.setSubscriptionProductReplacementParams(replacement)
        builder.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder().setOldPurchaseToken(oldToken).build())
      }
      builder.setProductDetailsParamsList(listOf(productParams.build()))
      purchaseInvoke = invoke
      val result = billing.launchBillingFlow(activity, builder.build())
      if (result.responseCode != BillingClient.BillingResponseCode.OK) {
        purchaseInvoke = null; invoke.reject("PLAY_${result.responseCode}", result.debugMessage.take(180))
      }
    }
  }

  @Command
  fun restorePurchases(invoke: Invoke) = queryPurchases(invoke)

  @Command
  fun manageSubscription(invoke: Invoke) {
    try {
      val uri = Uri.parse("https://play.google.com/store/account/subscriptions?sku=$productId&package=${activity.packageName}")
      activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); invoke.resolve(JSObject())
    } catch (_: Exception) { invoke.reject("PLAY_MANAGEMENT_UNAVAILABLE") }
  }

  private fun purchaseJson(purchase: Purchase): JSONObject = JSONObject().apply {
    put("products", JSONArray(purchase.products)); put("purchaseToken", purchase.purchaseToken)
    put("purchaseState", purchase.purchaseState); put("isAcknowledged", purchase.isAcknowledged)
    put("isAutoRenewing", purchase.isAutoRenewing); put("purchaseTime", purchase.purchaseTime)
    put("obfuscatedAccountId", purchase.accountIdentifiers?.obfuscatedAccountId ?: JSONObject.NULL)
    put("orderId", purchase.orderId ?: JSONObject.NULL)
  }
}
