import crypto from 'node:crypto';

/**
 * Motor de Pasarelas de Pago Automáticas (Stripe, PayPal, Binance Pay)
 * Incluye creación de órdenes, verificación activa servidor-a-servidor en modo Live
 * y verificación criptográfica de firmas de Webhooks.
 */

export function getDefaultGatewaysConfig() {
  return {
    stripe: {
      enabled: true,
      mode: 'sandbox', // 'sandbox' | 'live'
      label: 'Tarjeta Internacional (Stripe Visa / Mastercard)',
      publicKey: '',
      secretKey: '',
      webhookSecret: '',
    },
    paypal: {
      enabled: true,
      mode: 'sandbox',
      label: 'PayPal Checkout Instantáneo',
      clientId: '',
      clientSecret: '',
      webhookSecret: '',
    },
    binancePay: {
      enabled: true,
      mode: 'sandbox',
      label: 'Binance Pay (USDT Instantáneo)',
      apiKey: '',
      secretKey: '',
    },
  };
}

export async function createGatewayCheckoutSession({
  provider,
  gatewaysConfig,
  transaction,
  originUrl = 'http://localhost:4000',
}) {
  const gCfg = gatewaysConfig || getDefaultGatewaysConfig();

  if (provider === 'STRIPE') {
    const cfg = gCfg.stripe || {};
    if (!cfg.enabled) {
      throw new Error('La pasarela Stripe está deshabilitada por el administrador.');
    }

    if (cfg.mode === 'live' && cfg.secretKey) {
      const params = new URLSearchParams();
      params.append('mode', 'payment');
      params.append('success_url', `${originUrl}/?gateway_success=${transaction.id}`);
      params.append('cancel_url', `${originUrl}/?gateway_cancel=${transaction.id}`);
      params.append('client_reference_id', transaction.id);
      params.append('line_items[0][quantity]', '1');
      params.append('line_items[0][price_data][currency]', 'usd');
      params.append(
        'line_items[0][price_data][unit_amount]',
        String(Math.round(Number(transaction.amountUsd) * 100))
      );
      params.append(
        'line_items[0][price_data][product_data][name]',
        transaction.description
      );

      const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(`Stripe API Error: ${data?.error?.message || res.statusText}`);
      }
      return {
        mode: 'live',
        provider: 'STRIPE',
        externalSessionId: data.id,
        checkoutUrl: data.url,
      };
    }

    return {
      mode: 'sandbox',
      provider: 'STRIPE',
      externalSessionId: `cs_test_${crypto.randomBytes(8).toString('hex')}`,
      checkoutUrl: null,
    };
  }

  if (provider === 'PAYPAL') {
    const cfg = gCfg.paypal || {};
    if (!cfg.enabled) {
      throw new Error('La pasarela PayPal está deshabilitada por el administrador.');
    }

    if (cfg.mode === 'live' && cfg.clientId && cfg.clientSecret) {
      const base = 'https://api-m.paypal.com';
      const auth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString(
        'base64'
      );
      const tokenRes = await fetch(`${base}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      });
      const tokenJson = await tokenRes.json();
      if (!tokenRes.ok) {
        throw new Error('Error autenticando credenciales Live de PayPal.');
      }

      const orderRes = await fetch(`${base}/v2/checkout/orders`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          intent: 'CAPTURE',
          purchase_units: [
            {
              reference_id: transaction.id,
              description: transaction.description,
              amount: {
                currency_code: 'USD',
                value: Number(transaction.amountUsd).toFixed(2),
              },
            },
          ],
          application_context: {
            return_url: `${originUrl}/?gateway_success=${transaction.id}`,
            cancel_url: `${originUrl}/?gateway_cancel=${transaction.id}`,
          },
        }),
      });
      const orderData = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(
          `PayPal Order Error: ${orderData?.message || orderRes.statusText}`
        );
      }
      const approveLink = (orderData.links || []).find((l) => l.rel === 'approve');
      return {
        mode: 'live',
        provider: 'PAYPAL',
        externalSessionId: orderData.id,
        checkoutUrl: approveLink?.href || null,
      };
    }

    return {
      mode: 'sandbox',
      provider: 'PAYPAL',
      externalSessionId: `PAYPAL_TEST_${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      checkoutUrl: null,
    };
  }

  if (provider === 'BINANCE_PAY') {
    const cfg = gCfg.binancePay || {};
    if (!cfg.enabled) {
      throw new Error(
        'La pasarela Binance Pay está deshabilitada por el administrador.'
      );
    }

    if (cfg.mode === 'live' && cfg.apiKey && cfg.secretKey) {
      const timestamp = Date.now().toString();
      const nonce = crypto.randomBytes(16).toString('hex');
      const bodyObj = {
        env: { terminalType: 'WEB' },
        merchantTradeNo: transaction.id.replace(/[^a-zA-Z0-9]/g, ''),
        orderAmount: Number(transaction.amountUsd).toFixed(2),
        currency: 'USDT',
        goods: {
          goodsType: '02',
          goodsCategory: 'Z000',
          referenceGoodsId: transaction.planId || transaction.packageId || 'saas',
          goodsName: transaction.description,
        },
        returnUrl: `${originUrl}/?gateway_success=${transaction.id}`,
        cancelUrl: `${originUrl}/?gateway_cancel=${transaction.id}`,
      };
      const bodyStr = JSON.stringify(bodyObj);
      const payloadToSign = `${timestamp}\n${nonce}\n${bodyStr}\n`;
      const signature = crypto
        .createHmac('sha512', cfg.secretKey)
        .update(payloadToSign)
        .digest('hex')
        .toUpperCase();

      const res = await fetch(
        'https://bpay.binanceapi.com/binancepay/openapi/v2/order',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'BinancePay-Timestamp': timestamp,
            'BinancePay-Nonce': nonce,
            'BinancePay-Certificate-SN': cfg.apiKey,
            'BinancePay-Signature': signature,
          },
          body: bodyStr,
        }
      );
      const data = await res.json();
      if (!res.ok || data.status !== 'SUCCESS') {
        throw new Error(
          `Binance Pay Error: ${data?.errorMessage || res.statusText}`
        );
      }
      return {
        mode: 'live',
        provider: 'BINANCE_PAY',
        externalSessionId: data.data?.prepayId,
        checkoutUrl: data.data?.checkoutUrl,
      };
    }

    return {
      mode: 'sandbox',
      provider: 'BINANCE_PAY',
      externalSessionId: `BPAY_TEST_${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      checkoutUrl: null,
    };
  }

  throw new Error(`Pasarela desconocida: ${provider}`);
}

/**
 * Verifica servidor-a-servidor que una transacción en modo LIVE realmente fue pagada
 * en Stripe, PayPal o Binance Pay antes de activar la suscripción.
 */
export async function verifyLiveGatewayPayment({ gatewaysConfig, trx }) {
  if (!trx || trx.gatewayMode !== 'live') {
    return { verified: true, mode: 'sandbox' };
  }

  const gCfg = gatewaysConfig || {};

  if (trx.paymentMethod === 'STRIPE') {
    const cfg = gCfg.stripe;
    if (!cfg?.secretKey || !trx.externalSessionId) {
      return { verified: false, error: 'Faltan credenciales Live de Stripe para verificar.' };
    }
    const checkRes = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${trx.externalSessionId}`,
      { headers: { Authorization: `Bearer ${cfg.secretKey}` } }
    );
    const sessionData = await checkRes.json();
    if (!checkRes.ok || sessionData.payment_status !== 'paid') {
      return { verified: false, error: 'El pago aún no figura completado en Stripe.' };
    }
    return { verified: true };
  }

  if (trx.paymentMethod === 'PAYPAL') {
    const cfg = gCfg.paypal;
    if (!cfg?.clientId || !cfg?.clientSecret || !trx.externalSessionId) {
      return { verified: false, error: 'Faltan credenciales Live de PayPal para verificar.' };
    }
    const base = 'https://api-m.paypal.com';
    const auth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
    const tokenRes = await fetch(`${base}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const tokenJson = await tokenRes.json();
    if (!tokenRes.ok) {
      return { verified: false, error: 'No se pudo autenticar con PayPal Live.' };
    }

    const orderRes = await fetch(
      `${base}/v2/checkout/orders/${trx.externalSessionId}`,
      { headers: { Authorization: `Bearer ${tokenJson.access_token}` } }
    );
    const orderData = await orderRes.json();
    if (orderData.status === 'COMPLETED') {
      return { verified: true };
    }
    if (orderData.status === 'APPROVED') {
      const capRes = await fetch(
        `${base}/v2/checkout/orders/${trx.externalSessionId}/capture`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenJson.access_token}`,
            'Content-Type': 'application/json',
          },
        }
      );
      const capData = await capRes.json();
      if (capRes.ok && capData.status === 'COMPLETED') {
        return { verified: true };
      }
    }
    return { verified: false, error: 'La orden de PayPal aún no ha sido pagada.' };
  }

  if (trx.paymentMethod === 'BINANCE_PAY') {
    const cfg = gCfg.binancePay;
    if (!cfg?.apiKey || !cfg?.secretKey || !trx.externalSessionId) {
      return {
        verified: false,
        error: 'Faltan credenciales Live de Binance Pay para verificar.',
      };
    }
    const timestamp = Date.now().toString();
    const nonce = crypto.randomBytes(16).toString('hex');
    const bodyStr = JSON.stringify({ prepayId: trx.externalSessionId });
    const payloadToSign = `${timestamp}\n${nonce}\n${bodyStr}\n`;
    const signature = crypto
      .createHmac('sha512', cfg.secretKey)
      .update(payloadToSign)
      .digest('hex')
      .toUpperCase();

    const res = await fetch(
      'https://bpay.binanceapi.com/binancepay/openapi/v2/order/query',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'BinancePay-Timestamp': timestamp,
          'BinancePay-Nonce': nonce,
          'BinancePay-Certificate-SN': cfg.apiKey,
          'BinancePay-Signature': signature,
        },
        body: bodyStr,
      }
    );
    const data = await res.json();
    if (res.ok && data?.data?.status === 'PAID') {
      return { verified: true };
    }
    return { verified: false, error: 'La orden de Binance Pay aún no figura como PAID.' };
  }

  return { verified: false, error: 'Proveedor de pasarela desconocido.' };
}

/**
 * Valida autenticación/firma de Webhooks cuando la pasarela está en modo LIVE.
 * En modo Sandbox permite pruebas locales sin llave secreta externa.
 */
export function verifyWebhookSignature(provider, req, gatewaysConfig) {
  const gCfg = gatewaysConfig || {};

  if (provider === 'STRIPE') {
    const cfg = gCfg.stripe || {};
    if (cfg.mode !== 'live') return { valid: true };
    if (!cfg.webhookSecret) {
      return {
        valid: false,
        error: 'Webhook Secret de Stripe no configurado en modo Live.',
      };
    }
    const header = req.headers['stripe-signature'] || '';
    const tokenHeader = req.headers['x-webhook-secret'] || '';
    if (tokenHeader && tokenHeader === cfg.webhookSecret) return { valid: true };
    if (!header || !req.rawBody) {
      return { valid: false, error: 'Firma Stripe-Signature ausente.' };
    }
    const parts = Object.fromEntries(
      header.split(',').map((kv) => kv.split('='))
    );
    if (!parts.t || !parts.v1) {
      return { valid: false, error: 'Formato Stripe-Signature inválido.' };
    }
    const expected = crypto
      .createHmac('sha256', cfg.webhookSecret)
      .update(`${parts.t}.${req.rawBody}`)
      .digest('hex');
    return expected === parts.v1
      ? { valid: true }
      : { valid: false, error: 'Firma Stripe-Signature inválida.' };
  }

  if (provider === 'BINANCE' || provider === 'BINANCE_PAY') {
    const cfg = gCfg.binancePay || {};
    if (cfg.mode !== 'live') return { valid: true };
    if (!cfg.secretKey) {
      return { valid: false, error: 'Secret Key de Binance no configurada en modo Live.' };
    }
    const tokenHeader = req.headers['x-webhook-secret'] || '';
    if (tokenHeader && tokenHeader === cfg.secretKey) return { valid: true };
    const ts = req.headers['binancepay-timestamp'];
    const nonce = req.headers['binancepay-nonce'];
    const sig = req.headers['binancepay-signature'];
    if (!ts || !nonce || !sig || !req.rawBody) {
      return { valid: false, error: 'Cabeceras de firma BinancePay ausentes.' };
    }
    const expected = crypto
      .createHmac('sha512', cfg.secretKey)
      .update(`${ts}\n${nonce}\n${req.rawBody}\n`)
      .digest('hex')
      .toUpperCase();
    return expected === String(sig).toUpperCase()
      ? { valid: true }
      : { valid: false, error: 'Firma BinancePay inválida.' };
  }

  if (provider === 'PAYPAL') {
    const cfg = gCfg.paypal || {};
    if (cfg.mode !== 'live') return { valid: true };
    if (cfg.webhookSecret) {
      const tokenHeader = req.headers['x-webhook-secret'] || '';
      if (tokenHeader !== cfg.webhookSecret) {
        return { valid: false, error: 'Token de webhook PayPal inválido.' };
      }
    }
    return { valid: true };
  }

  return { valid: true };
}
