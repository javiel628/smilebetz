import crypto from 'node:crypto';

export interface StkPushInput {
  phone: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
  callbackUrl: string;
}

export interface StkPushResult {
  mode: 'MPESA_STK_PRODUCTION' | 'MPESA_STK_SANDBOX';
  checkoutRequestId: string;
  merchantRequestId: string;
  customerMessage: string;
  responseDescription: string;
}

export interface StkQueryResult {
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  resultCode: string;
  resultDesc: string;
}

export interface B2cPayoutInput {
  phone: string;
  amount: number;
  remarks: string;
  occasion: string;
  resultUrl: string;
  timeoutUrl: string;
}

export interface B2cPayoutResult {
  conversationId: string;
  originatorConversationId: string;
  responseDescription: string;
}

function getDarajaConfig() {
  const consumerKey = (process.env.DARAJA_CONSUMER_KEY || '').trim();
  const consumerSecret = (process.env.DARAJA_CONSUMER_SECRET || '').trim();
  const shortcode = (process.env.DARAJA_SHORTCODE || '').trim();
  const passkey = (process.env.DARAJA_PASSKEY || '').trim();
  const partyB = (process.env.DARAJA_PARTY_B || shortcode).trim();
  const rawTxType = (process.env.DARAJA_TRANSACTION_TYPE || 'CustomerPayBillOnline').trim();
  const transactionType =
    rawTxType === 'CustomerBuyGoodsOnline' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline';
  const env: 'production' | 'sandbox' =
    (process.env.DARAJA_ENV || 'production').trim().toLowerCase() === 'sandbox' ? 'sandbox' : 'production';
  const baseUrl =
    env === 'sandbox' ? 'https://sandbox.safaricom.co.ke' : 'https://api.safaricom.co.ke';
  const initiatorName = (process.env.DARAJA_INITIATOR_NAME || '').trim();
  const securityCredential = (process.env.DARAJA_SECURITY_CREDENTIAL || '').trim();

  return {
    consumerKey,
    consumerSecret,
    shortcode,
    partyB,
    transactionType,
    passkey,
    env,
    baseUrl,
    initiatorName,
    securityCredential,
  };
}

export function isDarajaConfigured(): boolean {
  const cfg = getDarajaConfig();
  return Boolean(cfg.consumerKey && cfg.consumerSecret && cfg.shortcode && cfg.passkey);
}

export function isB2cConfigured(): boolean {
  const cfg = getDarajaConfig();
  return Boolean(
    cfg.consumerKey &&
      cfg.consumerSecret &&
      cfg.shortcode &&
      cfg.initiatorName &&
      cfg.securityCredential
  );
}

export function getMpesaEnvMode(): 'production' | 'sandbox' {
  return getDarajaConfig().env;
}

function formatDarajaTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    date.getFullYear().toString() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

async function fetchDarajaAccessToken(): Promise<string> {
  const cfg = getDarajaConfig();
  const auth = Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`).toString('base64');
  const response = await fetch(`${cfg.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${auth}`,
    },
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`M-Pesa authentication failed (${response.status}): ${errText}`);
  }
  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('M-Pesa gateway response missing access token.');
  }
  return data.access_token;
}

export async function initiateStkPush(input: StkPushInput): Promise<StkPushResult> {
  const cfg = getDarajaConfig();
  if (!isDarajaConfigured()) {
    throw new Error('Live M-Pesa deposits are not configured on the server.');
  }

  const token = await fetchDarajaAccessToken();
  const timestamp = formatDarajaTimestamp();
  const password = Buffer.from(`${cfg.shortcode}${cfg.passkey}${timestamp}`).toString('base64');
  const payload = {
    BusinessShortCode: cfg.shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: cfg.transactionType,
    Amount: Math.round(input.amount),
    PartyA: input.phone,
    PartyB: cfg.partyB || cfg.shortcode,
    PhoneNumber: input.phone,
    CallBackURL: input.callbackUrl,
    AccountReference: input.accountReference,
    TransactionDesc: input.transactionDesc,
  };

  const res = await fetch(`${cfg.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const json = (await res.json()) as {
    MerchantRequestID?: string;
    CheckoutRequestID?: string;
    ResponseCode?: string;
    ResponseDescription?: string;
    CustomerMessage?: string;
    errorMessage?: string;
  };

  if (res.ok && json.ResponseCode === '0' && json.CheckoutRequestID) {
    return {
      mode: cfg.env === 'production' ? 'MPESA_STK_PRODUCTION' : 'MPESA_STK_SANDBOX',
      checkoutRequestId: json.CheckoutRequestID,
      merchantRequestId: json.MerchantRequestID || `MR-${crypto.randomBytes(6).toString('hex')}`,
      customerMessage: json.CustomerMessage || 'Check your phone and enter your M-Pesa PIN to complete payment.',
      responseDescription: json.ResponseDescription || 'M-Pesa STK push sent to handset.',
    };
  }

  const reason = json.errorMessage || json.ResponseDescription || `M-Pesa request declined (${res.status})`;
  throw new Error(reason);
}

export async function queryStkPushStatus(checkoutRequestId: string): Promise<StkQueryResult> {
  const cfg = getDarajaConfig();
  if (!isDarajaConfigured()) {
    return { status: 'PENDING', resultCode: '', resultDesc: 'M-Pesa gateway not configured' };
  }

  const token = await fetchDarajaAccessToken();
  const timestamp = formatDarajaTimestamp();
  const password = Buffer.from(`${cfg.shortcode}${cfg.passkey}${timestamp}`).toString('base64');

  const res = await fetch(`${cfg.baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: cfg.shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  });

  const json = (await res.json()) as {
    ResponseCode?: string;
    ResultCode?: string | number;
    ResultDesc?: string;
    errorCode?: string;
    errorMessage?: string;
  };

  // Safaricom returns errorCode 500.001.1001 ("The transaction is being processed") while awaiting PIN
  if (json.errorCode === '500.001.1001' || (json.errorMessage || '').toLowerCase().includes('being processed')) {
    return { status: 'PENDING', resultCode: '', resultDesc: 'Waiting for M-Pesa confirmation on phone.' };
  }

  if (json.ResultCode !== undefined && json.ResultCode !== null) {
    const code = String(json.ResultCode);
    const desc = json.ResultDesc || 'M-Pesa status received';
    if (code === '0') {
      return { status: 'COMPLETED', resultCode: code, resultDesc: desc };
    }
    return { status: 'FAILED', resultCode: code, resultDesc: desc };
  }

  return {
    status: 'PENDING',
    resultCode: '',
    resultDesc: json.errorMessage || 'Awaiting M-Pesa confirmation.',
  };
}

export async function initiateB2CPayout(input: B2cPayoutInput): Promise<B2cPayoutResult> {
  const cfg = getDarajaConfig();
  if (!isB2cConfigured()) {
    throw new Error('Automated M-Pesa B2C payout credentials are not configured.');
  }

  const token = await fetchDarajaAccessToken();
  const payload = {
    InitiatorName: cfg.initiatorName,
    SecurityCredential: cfg.securityCredential,
    CommandID: 'BusinessPayment',
    Amount: Math.round(input.amount),
    PartyA: cfg.shortcode,
    PartyB: input.phone,
    Remarks: input.remarks.slice(0, 100),
    QueueTimeOutURL: input.timeoutUrl,
    ResultURL: input.resultUrl,
    Occasion: input.occasion.slice(0, 100),
  };

  const res = await fetch(`${cfg.baseUrl}/mpesa/b2c/v1/paymentrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const json = (await res.json()) as {
    ConversationID?: string;
    OriginatorConversationID?: string;
    ResponseCode?: string;
    ResponseDescription?: string;
    errorMessage?: string;
  };

  if (res.ok && json.ResponseCode === '0' && json.ConversationID) {
    return {
      conversationId: json.ConversationID,
      originatorConversationId: json.OriginatorConversationID || `OC-${crypto.randomBytes(6).toString('hex')}`,
      responseDescription: json.ResponseDescription || 'M-Pesa B2C payout submitted.',
    };
  }

  const reason = json.errorMessage || json.ResponseDescription || `M-Pesa B2C payout failed (${res.status})`;
  throw new Error(reason);
}
