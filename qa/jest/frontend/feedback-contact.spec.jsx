import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FeedbackContact } from '../../../src/app/staff/venues/[venue]/management/feedback/feedback-contact';
import { useStaffScope } from '../../../src/state/staff-provider';

jest.mock('../../../src/state/staff-provider', () => ({ useStaffScope: jest.fn() }));
const row = { reference: 'FB-000000000000000000000001', contactAvailable: true };
const email = 'reveal-canary@example.invalid';
const initialFetch = globalThis.fetch;
const reveal = () => fireEvent.click(screen.getByRole('button', { name: 'Reveal test email' }));
beforeEach(() => {
  useStaffScope.mockReturnValue({ scope: 'scope-q', revision: null });
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ email }) });
});
afterEach(() => { globalThis.fetch = initialFetch; });

test('reveals only on demand with no browser cache, hides on blur, and logs structured outcome without email', async () => {
  const record = jest.fn();
  render(<FeedbackContact row={row} venue="bistro" version={3} record={record} />);
  expect(screen.queryByText(email, { exact: false })).not.toBeInTheDocument();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  reveal();
  expect(await screen.findByText(`Test email: ${email}`)).toBeVisible();
  expect(globalThis.fetch).toHaveBeenCalledWith(
    `/api/v1/venues/bistro/feedback/${row.reference}/contact`,
    expect.objectContaining({ method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'X-Staff-Scope': 'scope-q', 'If-Match': '"3"' } }),
  );
  fireEvent.blur(window);
  expect(screen.queryByText(email, { exact: false })).not.toBeInTheDocument();
  reveal();
  expect(await screen.findByText(`Test email: ${email}`)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Follow-up outcome'), { target: { value: 'attempted' } });
  fireEvent.click(screen.getByRole('button', { name: 'Record follow-up' }));
  expect(record).toHaveBeenCalledWith('attempted');
  expect(screen.queryByText(email, { exact: false })).not.toBeInTheDocument();
});

test('does not show a stale reveal after the active staff scope has changed', async () => {
  let finish;
  globalThis.fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const record = jest.fn();
  const view = render(<FeedbackContact row={row} venue="bistro" version={3} record={record} />);
  reveal();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  useStaffScope.mockReturnValue({ scope: 'another-scope', revision: null });
  view.rerender(<FeedbackContact row={row} venue="bistro" version={3} record={record} />);
  await act(async () => finish({ ok: true, json: async () => ({ email }) }));
  expect(screen.queryByText(email, { exact: false })).not.toBeInTheDocument();
});

test('keeps provider failures generic without showing a private response body', async () => {
  globalThis.fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ email, message: email }) });
  render(<FeedbackContact row={row} venue="bistro" version={3} record={jest.fn()} />);
  reveal();
  expect(await screen.findByRole('alert')).toHaveTextContent('Contact is unavailable');
  expect(screen.queryByText(email, { exact: false })).not.toBeInTheDocument();
});
