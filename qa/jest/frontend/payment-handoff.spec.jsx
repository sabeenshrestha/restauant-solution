import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PaymentHandoff } from '../../../src/app/t/[tableToken]/pay/payment-handoff';

const summary = { reference: 'ORD-4821', state: 'ready', table: { venueName: 'The Hearth & Vine', floorName: 'Upstairs', tableLabel: 'Table 12' },
  lines: [{ id: 'salmon', name: 'Pan-Seared Salmon', choices: [], quantity: 2, unitCents: 2600 },
    { id: 'fries', name: 'Truffle Fries', choices: [], quantity: 1, unitCents: 1200 },
    { id: 'water', name: 'Sparkling Water', choices: [], quantity: 2, unitCents: 525 }], totalCents: 7450 };
const props = { summary, endpoint: '/checkout', attempt: 'a'.repeat(64), cartHref: '/cart' };
const saved = global.fetch;
afterEach(() => { cleanup(); global.fetch = saved; });

test('renders the S13 reference, confirmed quantities and amount without inventing GST', () => {
  render(<PaymentHandoff {...props} />);
  expect(screen.getByRole('heading', { name: 'Review & pay your bill' })).toBeVisible();
  expect(within(screen.getByRole('region', { name: 'Order reference' })).getByText('#ORD-4821')).toBeVisible();
  const header = within(screen.getByRole('banner'));
  expect(header.getByText('The Hearth & Vine')).toBeVisible();
  expect(header.queryByText(/Upstairs Table 12/)).not.toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Order reference' })).getByText('Upstairs Table 12')).toBeVisible();
  expect(screen.getByText('5 items')).toBeVisible();
  expect(screen.getByText('A$52.00')).toBeVisible();
  expect(screen.getAllByText('A$74.50')).toHaveLength(2);
  expect(screen.queryByText(/GST/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Continue to secure checkout' })).toBeEnabled();
});

test('stale checkout returns to cart; an uncertain Stripe return cannot start a second payment', async () => {
  global.fetch = jest.fn().mockResolvedValue({ status: 409, json: async () => ({ kind: 'blocked' }) });
  const view = render(<PaymentHandoff {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Continue to secure checkout' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('changed before payment');
  expect(screen.getByRole('link', { name: 'Return to cart' })).toHaveAttribute('href', '/cart');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ action: 'open', key: props.attempt });
  view.unmount();
  render(<PaymentHandoff {...props} returned />);
  expect(screen.getByRole('heading', { name: 'Checking payment' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Continue to secure checkout' })).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Check status again' })).toBeEnabled());
});

test('only a verified response displays Paid and does not offer another checkout', async () => {
  global.fetch = jest.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ kind: 'paid' }) });
  render(<PaymentHandoff {...props} returned />);
  expect(await screen.findByText('Payment Confirmed')).toBeVisible();
  expect(screen.getByText(/No kitchen order or receipt/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /checkout/i })).not.toBeInTheDocument();
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ action: 'status', key: props.attempt });
});

test('failed status requests can be retried without opening a checkout', async () => {
  global.fetch = jest.fn()
    .mockRejectedValueOnce(new Error('Network offline'))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ kind: 'open' }) });
  render(<PaymentHandoff {...props} />);
  cleanup();
  render(<PaymentHandoff {...props} summary={{ ...summary, state: 'started' }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check status again' }));
  expect(await screen.findByRole('button', { name: 'Resume secure checkout' })).toBeVisible();
  expect(global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body).action)).toEqual(['status', 'status']);
});

test('reports only the confirmed sandbox dispatch outcome', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ kind: 'paid', dispatch: 'sent' }) });
  render(<PaymentHandoff {...props} returned />);
  expect(await screen.findByText('Test order sent to the kitchen. No receipt was issued.')).toBeVisible();
  cleanup();
  render(<PaymentHandoff {...props} summary={{ ...summary, state: 'paid', dispatch: 'held' }} />);
  expect(screen.getByText(/Payment was confirmed, but the test order was not sent/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /checkout/i })).not.toBeInTheDocument();
});


test('the verified paid handoff offers a receipt only for the device grant', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ kind: 'paid', dispatch: 'sent' }) });
  render(<PaymentHandoff {...props} returned receiptHref="/private-receipt" />);
  expect(await screen.findByRole('link', { name: 'View receipt' })).toHaveAttribute('href', '/private-receipt');
  expect(screen.queryByRole('button', { name: /checkout/i })).not.toBeInTheDocument();
});

test('confirmed payment under refund review does not ask the guest to pay again', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ kind: 'paid', dispatch: 'review' }) });
  render(<PaymentHandoff {...props} returned />);
  expect(await screen.findByText(/staff for refund review/)).not.toHaveTextContent('No refund has been issued.');
  expect(screen.getByText('Payment Confirmed')).toBeVisible();
  expect(screen.queryByRole('button', { name: /checkout/i })).not.toBeInTheDocument();
});

test('expired checkout keeps the reference and requires explicit acceptance of updated terms', async () => {
  const next = { ok: true, json: async () => ({ kind: 'retryable', checkoutGeneration: 0 }) };
  global.fetch = jest.fn().mockResolvedValueOnce(next)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ kind: 'retry_review', checkoutGeneration: 0,
      quote: 'b'.repeat(64), previousTotalCents: 7450, totalCents: 5200, lines: summary.lines.slice(0, 1) }) })
    .mockResolvedValueOnce({ ok: false, json: async () => ({ kind: 'checking' }) });
  render(<PaymentHandoff {...props} returned />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try payment again' }));
  expect(await screen.findByRole('heading', { name: 'Review changed bill' })).toBeVisible();
  const proposal = within(screen.getByRole('region', { name: 'Updated order summary' }));
  expect(proposal.getByText('A$74.50')).toBeVisible();
  expect(proposal.getAllByText('A$52.00')).toHaveLength(2);
  expect(proposal.queryByText('Truffle Fries')).not.toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Order reference' })).getByText('#ORD-4821')).toBeVisible();
  expect(global.fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Accept updated bill & retry' }));
  expect(await screen.findByRole('heading', { name: 'Checking payment' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Try payment again' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Return to cart' })).not.toBeInTheDocument();
  expect(global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { action: 'status', key: props.attempt },
    { action: 'retry', key: props.attempt, checkoutGeneration: 0 },
    { action: 'retry', key: props.attempt, checkoutGeneration: 0, quote: 'b'.repeat(64) },
  ]);
});

test('a prior tab displays the winning payment total and cannot retry a paid bill', async () => {
  const updated = { lines: summary.lines.slice(0, 1), totalCents: 5200, table: summary.table };
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ kind: 'retryable', checkoutGeneration: 0 }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ kind: 'paid', bill: updated }) });
  render(<PaymentHandoff {...props} returned />);
  fireEvent.click(await screen.findByRole('button', { name: 'Try payment again' }));
  expect(await screen.findByRole('heading', { name: 'A$52.00' })).toBeVisible();
  expect(screen.queryByText('A$74.50')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Try payment again' })).not.toBeInTheDocument();
});

test('S14 resume uses compact status panels and in-person help without contacting staff', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ kind: 'open' }) });
  render(<PaymentHandoff {...props} returned />);
  expect(await screen.findByRole('heading', { name: 'Payment was not completed' })).toBeVisible();
  const reference = within(screen.getByRole('region', { name: 'Order reference' }));
  expect(reference.getByText('Total Due')).toBeVisible();
  expect(reference.getByText('Upstairs Table 12')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Payment and food progress' })).toHaveTextContent('Order not sent to kitchen yet');
  expect(screen.getByRole('button', { name: 'Resume secure checkout' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Try payment again' })).not.toBeInTheDocument();
  const help = screen.getByRole('button', { name: 'Ask Server for Help' });
  fireEvent.click(help);
  expect(help).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText(/This button doesn’t send a request/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'View order summary' }));
  expect(screen.getByText('Pan-Seared Salmon').closest('details')).toHaveAttribute('open');
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('S14 offline view preserves the reference without offering another payment', () => {
  const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
  global.fetch = jest.fn();
  try {
    render(<PaymentHandoff {...props} returned />);
    expect(screen.getByRole('status')).toHaveTextContent('Connection Lost • Pending');
    expect(screen.getByRole('heading', { name: 'Checking payment' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Check status again' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /try payment|secure checkout/i })).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    online.mockRestore();
  }
});

test('S14 paid progress highlights only the confirmed kitchen stage', () => {
  render(<PaymentHandoff {...props} summary={{ ...summary, state: 'paid', dispatch: 'sent' }} />);
  const stages = within(screen.getByRole('list', { name: 'Confirmed kitchen stage' })).getAllByRole('listitem');
  expect(stages[0]).toHaveAttribute('aria-current', 'step');
  expect(stages.slice(1).every(stage => !stage.hasAttribute('aria-current'))).toBe(true);
  expect(screen.queryByRole('button', { name: /retry|checkout/i })).not.toBeInTheDocument();
});

test('a paid guest sees Cook progress update without a reload or another payment request', async () => {
  jest.useFakeTimers();
  try {
    const reply = progress => ({ ok: true, json: async () => ({ kind: 'progress', progress }) });
    const progress = jest.fn().mockResolvedValueOnce(reply('sent'))
      .mockResolvedValueOnce(reply('preparing')).mockRejectedValueOnce(new Error('Temporary outage'))
      .mockResolvedValueOnce(reply('ready'));
    global.fetch = jest.fn((_, init) => JSON.parse(init.body).action === 'progress' ? progress()
      : Promise.resolve({ ok: true, json: async () => ({ kind: 'paid', dispatch: 'sent' }) }));
    const view = render(<PaymentHandoff {...props} summary={{ ...summary, state: 'paid', dispatch: 'sent' }} />);
    const card = within(screen.getByRole('region', { name: 'Food progress' }));
    const step = () => card.getAllByRole('listitem').find(x => x.getAttribute('aria-current') === 'step');
    expect(step()).toHaveTextContent('Sent to Kitchen');
    await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
    expect(step()).toHaveTextContent('Preparing');
    await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
    expect(step()).toHaveTextContent('Preparing');
    await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
    expect(step()).toHaveTextContent('Ready');
    expect(screen.getByText('Payment Confirmed')).toBeVisible();
    const requests = global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(requests.filter(body => body.action === 'progress')).toEqual(Array(4).fill({ action: 'progress', key: props.attempt }));
    expect(requests.filter(body => body.action !== 'progress')).toEqual([{ action: 'status', key: props.attempt }]);
    view.unmount();
    await act(async () => { await jest.advanceTimersByTimeAsync(20000); });
    expect(global.fetch).toHaveBeenCalledTimes(5);
  } finally { jest.useRealTimers(); }
});

test('an unpaid or held bill never starts a guest kitchen poll', () => {
  global.fetch = jest.fn();
  const view = render(<PaymentHandoff {...props} />);
  view.unmount();
  render(<PaymentHandoff {...props} summary={{ ...summary, state: 'paid', dispatch: 'held' }} />);
  expect(global.fetch).not.toHaveBeenCalled();
});

test('assisted link shows no bill before explicit claim and handles a lost or used link safely', async () => {
  const { ClaimAssistedBill } = await import('../../../src/app/t/[tableToken]/pay/claim-assisted-bill');
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ status: 428, ok: false, json: async () => ({ kind: 'device_required' }) })
    .mockResolvedValueOnce({ status: 404, ok: false, json: async () => ({ kind: 'unavailable' }) });
  render(<ClaimAssistedBill endpoint="/checkout" attempt={props.attempt} />);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(screen.queryByText('ORD-4821')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open bill on this device' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Do not start a new payment.');
  expect(global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { action: 'claim', key: props.attempt }, { action: 'claim', key: props.attempt },
  ]);
});

test('a completed refund is shown on the reopened confirmation', () => {
  render(<PaymentHandoff {...props} summary={{ ...props.summary, state: 'paid', dispatch: 'review',
    refunds: { pendingCents: 0, refundedCents: 1800, needsFollowUp: false } }} />);
  expect(screen.getByText('A$18.00 refunded.')).toBeVisible();
  expect(screen.queryByText(/No refund has been issued/)).toBeNull();
});

test('a dispatched order refreshes pending and completed refunds while the guest stays on screen', async () => {
  jest.useFakeTimers();
  const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  try {
    let checks = 0;
    global.fetch = jest.fn(async (_, init) => {
      const { action } = JSON.parse(init.body);
      if (action === 'progress') return { ok: true, json: async () => ({ kind: 'progress', progress: 'cancelled' }) };
      checks++;
      if (checks === 2) throw Error('Temporary outage');
      const refunds = checks === 1 ? { pendingCents: 1200, refundedCents: 0 } : { pendingCents: 0, refundedCents: 1200 };
      return { ok: true, json: async () => ({ kind: 'paid', dispatch: 'sent', bill: { ...summary, refunds } }) };
    });
    const view = render(<PaymentHandoff {...props} summary={{ ...summary, state: 'paid', dispatch: 'sent' }} />);
    const tick = () => act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    await tick();
    expect(screen.getByText('A$12.00 pending verification.')).toBeVisible();
    hidden.mockReturnValue(true);
    await tick();
    expect(checks).toBe(1);
    hidden.mockReturnValue(false);
    await tick();
    expect(screen.getByText('A$12.00 pending verification.')).toBeVisible();
    await tick();
    expect(screen.getByText('A$12.00 refunded.')).toBeVisible();
    expect(screen.queryByText(/pending verification/)).toBeNull();
    expect(screen.getByText('Payment Confirmed')).toBeVisible();
    expect(global.fetch.mock.calls.every(([, init]) => ['progress', 'status'].includes(JSON.parse(init.body).action))).toBe(true);
    view.unmount();
    await tick();
    expect(checks).toBe(3);
  } finally { hidden.mockRestore(); jest.useRealTimers(); }
});

test('CR-33: recovery permits two discovery pages and intent verification before timing out', async () => {
  jest.useFakeTimers();
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  try {
    global.fetch = jest.fn(async (_, { signal }) => {
      await new Promise(resolve => setTimeout(resolve, 31000));
      signal.throwIfAborted();
      return { ok: true, json: async () => ({ kind: 'retryable', checkoutGeneration: 0 }) };
    });
    render(<PaymentHandoff {...props} returned />);
    await act(async () => { await jest.advanceTimersByTimeAsync(16000); });
    expect(screen.queryByRole('button', { name: 'Try payment again' })).toBeNull();
    await act(async () => { await jest.advanceTimersByTimeAsync(15000); });
    expect(screen.getByRole('button', { name: 'Try payment again' })).toBeEnabled();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  } finally { timeout.mockRestore(); jest.useRealTimers(); }
});
