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
