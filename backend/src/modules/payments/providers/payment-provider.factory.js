class PaymentProviderRegistry {
  constructor() {
    this.providers = new Map();
  }

  register(name, providerInstance) {
    this.providers.set(name.toUpperCase(), providerInstance);
  }

  get(name) {
    const provider = name ? this.providers.get(String(name).toUpperCase()) : this.providers.get('MANUAL');
    if (!provider) {
      if (!name) return this.providers.get('MANUAL');
      throw new Error(`Payment provider "${name}" is not configured for live transaction verification.`);
    }
    return provider;
  }
}

export const providerRegistry = new PaymentProviderRegistry();

// Simulated payment gateway processing logic
const mockProcessPayment = async (amount, currency, paymentNumber) => {
  // Simulate processing network delay
  await new Promise((resolve) => setTimeout(resolve, 300));

  // 95% success rate simulation
  const isSuccessful = Math.random() > 0.05;
  const txnId = `TXN-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  if (isSuccessful) {
    return {
      status: 'SUCCESS',
      transactionId: txnId,
      gatewayReference: `REF-${Math.floor(Math.random() * 1000000)}`,
      response: { code: 'PAYMENT_SUCCESS', message: 'Transaction authorized', raw_response: { amount, currency, paymentNumber } },
      message: 'Transaction processed successfully.'
    };
  } else {
    return {
      status: 'FAILED',
      transactionId: txnId,
      gatewayReference: null,
      response: { code: 'PAYMENT_FAILED', message: 'Insufficient funds or gateway timeout' },
      message: 'Transaction failed.'
    };
  }
};

// Register Manual (records manual disbursement details without pretending external UPI/bank confirmation)
providerRegistry.register('MANUAL', {
  process: async (amount, currency, paymentNumber) => ({
    status: 'SUCCESS',
    gatewayStatus: 'MANUAL_RECORDED',
    transactionId: null,
    gatewayReference: `MANUAL-SETTLE-${paymentNumber || Date.now()}`,
    response: {
      code: 'MANUAL_RECORDED',
      externallyVerified: false,
      message: 'Manual settlement recorded (external bank/UPI transaction was not automatically verified by a live gateway).',
    },
    message: 'Manual settlement recorded (external bank/UPI transaction not automatically verified).',
  })
});

// Register integrations
providerRegistry.register('RAZORPAY', { process: mockProcessPayment });
providerRegistry.register('STRIPE', { process: mockProcessPayment });
providerRegistry.register('PAYPAL', { process: mockProcessPayment });
providerRegistry.register('PHONEPE', { process: mockProcessPayment });
providerRegistry.register('CASHFREE', { process: mockProcessPayment });
providerRegistry.register('PAYU', { process: mockProcessPayment });
providerRegistry.register('BANK_API', { process: mockProcessPayment });
