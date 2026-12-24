import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FeedbackForm } from '../../../src/app/feedback/[feedbackToken]/feedback-form';

const oldFetch = globalThis.fetch;
const token = 'synthetic-qr';
const reference = 'FB-000000000000000000000001';
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
const fill = (message = 'Please serve the tea hotter.') => {
  fireEvent.click(screen.getByRole('radio', { name: 'Suggestion' }));
  fireEvent.change(screen.getByRole('textbox', { name: /Your feedback/ }), { target: { value: message } });
};
const response = { ok: true, status: 201, json: async () => ({ received: true, reference }) };

beforeEach(() => { globalThis.fetch = jest.fn(); });
afterEach(() => {
  globalThis.fetch = oldFetch;
  jest.restoreAllMocks();
  delete navigator.clipboard;
});

test('shows a focused validation summary and flags both required fields without posting', () => {
  render(<FeedbackForm token={token} />);
  send();
  expect(screen.getByRole('alert')).toHaveFocus();
  expect(screen.getByText('Select a feedback category.')).toBeVisible();
  expect(screen.getByRole('textbox', { name: /Your feedback/ })).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText('Enter your feedback.')).toBeVisible();
  fill('   ');
  send();
  expect(screen.queryByText('Select a feedback category.')).not.toBeInTheDocument();
  expect(screen.getByText('Enter your feedback.')).toBeVisible();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test('sends minimal anonymous feedback and shows a focused copyable reference without claiming staff were notified', async () => {
  globalThis.fetch.mockResolvedValue(response);
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<FeedbackForm token={token} />);
  fill();
  send();
  const receipt = within(await screen.findByRole('region', { name: 'Thank you for your feedback' }));
  expect(receipt.getByRole('heading')).toHaveFocus();
  expect(receipt.getByText(reference)).toBeVisible();
  expect(receipt.getByText('Suggestion')).toBeVisible();
  expect(receipt.queryByText(/staff (were|have been) notified/i)).not.toBeInTheDocument();
  const [path, request] = globalThis.fetch.mock.calls[0];
  expect(path).toBe('/api/v1/feedback/synthetic-qr/cases');
  expect(JSON.parse(request.body)).toEqual({ category: 'suggestion', message: 'Please serve the tea hotter.' });
  expect(request.headers['Idempotency-Key']).toBeTruthy();
  fireEvent.click(receipt.getByRole('button', { name: 'Copy case reference' }));
  expect(await receipt.findByText('Case reference copied.')).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(reference);
  fireEvent.click(receipt.getByRole('button', { name: 'Send another note' }));
  expect(screen.getByRole('heading', { name: 'Tell us about your visit' })).toHaveFocus();
  expect(screen.getByRole('textbox', { name: /Your feedback/ })).toHaveValue('');
  expect(screen.getByRole('radio', { name: 'Suggestion' })).not.toBeChecked();
});

test('includes optional identifiers only when entered and preserves a manual clipboard fallback', async () => {
  globalThis.fetch.mockResolvedValue(response);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: jest.fn().mockRejectedValue(Error('denied')) } });
  render(<FeedbackForm token={token} />);
  fill();
  fireEvent.click(screen.getByText('Optional table and order details'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Table (optional)' }), { target: { value: ' Everest ' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Order reference (optional)' }), { target: { value: 'QA-123' } });
  send();
  const receipt = within(await screen.findByRole('region', { name: 'Thank you for your feedback' }));
  expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toMatchObject({ tableLabel: 'Everest', orderReference: 'QA-123' });
  expect(receipt.getByText(/optional table or order details you entered were included/)).toBeVisible();
  expect(receipt.queryByText('QA-123')).not.toBeInTheDocument();
  fireEvent.click(receipt.getByRole('button', { name: 'Copy case reference' }));
  expect(await receipt.findByText(/Select the case reference/)).toBeVisible();
  expect(receipt.getByText(reference)).toBeVisible();
});

test('preserves input and the idempotency key after an uncertain response', async () => {
  globalThis.fetch.mockRejectedValueOnce(Error('network lost')).mockResolvedValueOnce(response);
  render(<FeedbackForm token={token} />);
  fill();
  send();
  expect(await screen.findByRole('alert')).toHaveTextContent('Retry without changing it');
  expect(screen.getByRole('textbox', { name: /Your feedback/ })).toHaveValue('Please serve the tea hotter.');
  send();
  expect(await screen.findByText(reference)).toBeVisible();
  expect(globalThis.fetch.mock.calls[1][1].headers['Idempotency-Key']).toBe(globalThis.fetch.mock.calls[0][1].headers['Idempotency-Key']);
});

test('table help gives in-person directions without calling the feedback endpoint', () => {
  render(<FeedbackForm token={token} />);
  const help = screen.getByText('Need immediate table help?');
  fireEvent.click(help);
  expect(screen.getByText(/doesn’t send an immediate alert/)).toBeVisible();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test('allows only complete explicit consent with synthetic email on the QA form', async () => {
  globalThis.fetch.mockResolvedValue(response);
  render(<FeedbackForm token={token} contactQa />);
  fill();
  fireEvent.click(screen.getByText('Optional follow-up email (testing only)'));
  const email = screen.getByLabelText('Test email (optional)');
  fireEvent.change(email, { target: { value: 'tester@example.invalid' } });
  send();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'I agree to be contacted about this feedback.' }));
  fireEvent.change(email, { target: { value: 'not-a-test@example.com' } });
  send();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  fireEvent.change(email, { target: { value: 'tester@example.invalid' } });
  send();
  const receipt = await screen.findByRole('region', { name: 'Thank you for your feedback' });
  expect(receipt).not.toHaveTextContent('tester@example.invalid');
  expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toMatchObject({
    contactConsent: true, contactEmail: 'tester@example.invalid',
  });
});
