import { fireEvent, render, screen } from '@testing-library/react';
import { TableHelp } from '../../../src/app/t/[tableToken]/table-help';

const props = { url: '/api/v1/tables/demo/requests', destination: 'Upstairs · Ama Dablam', online: true };
const original = global.fetch;
afterEach(() => { global.fetch = original; });
const button = () => screen.getByRole('button', { name: 'Request water', hidden: true });

test('sends water to the current table and reuses the key after an unconfirmed response', async () => {
  global.fetch = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
    ok: true, json: async () => ({ received: true }),
  });
  render(<TableHelp {...props} />);
  fireEvent.click(screen.getByText('Need table help?'));
  expect(screen.getByText(props.destination)).toBeInTheDocument();
  fireEvent.click(button());
  await screen.findByText(/couldn’t confirm/i);
  fireEvent.click(button());
  await screen.findByText('Water request received.');
  const headers = global.fetch.mock.calls.map(call => call[1].headers);
  expect(headers[0]['Idempotency-Key']).toBeTruthy();
  expect(headers[0]['Idempotency-Key']).toBe(headers[1]['Idempotency-Key']);
  expect(global.fetch.mock.calls[0][1].body).toBe('{"kind":"water"}');
});

test('offline guests get the in-person fallback, not a queued write', () => {
  global.fetch = jest.fn();
  render(<TableHelp {...props} online={false} />);
  fireEvent.click(screen.getByText('Need table help?'));
  expect(button()).toBeDisabled();
  expect(screen.getByText(/you’re offline/i)).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('water and clearing at one table use separate keys and independent confirmations', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ received: true }) });
  render(<TableHelp {...props} />);
  fireEvent.click(screen.getByText('Need table help?'));
  fireEvent.click(screen.getByRole('button', { name: 'Clear plates' }));
  await screen.findByText('Clearing request received.');
  expect(button()).toBeEnabled();
  fireEvent.click(button());
  await screen.findByText('Water request received.');
  expect(screen.getByText('Clearing request received.')).toBeInTheDocument();
  const [clearing, water] = global.fetch.mock.calls.map(call => call[1]);
  expect(JSON.parse(clearing.body)).toEqual({ kind: 'clearing' });
  expect(JSON.parse(water.body)).toEqual({ kind: 'water' });
  expect(clearing.headers['Idempotency-Key']).not.toBe(water.headers['Idempotency-Key']);
});

test('other help sends only the request type and confirms independently', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ received: true }) });
  render(<TableHelp {...props} />);
  fireEvent.click(screen.getByText('Need table help?'));
  fireEvent.click(screen.getByRole('button', { name: 'Request help' }));
  await screen.findByText('Other help request received.');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ kind: 'other_help' });
  expect(screen.getByRole('button', { name: 'Clear plates' })).toBeEnabled();
  expect(button()).toBeEnabled();
});
