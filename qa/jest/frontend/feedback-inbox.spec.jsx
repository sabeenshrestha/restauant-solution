import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { FeedbackInboxPanel } from '../../../src/app/staff/venues/[venue]/management/feedback/feedback-inbox-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { useFeedbackInboxQuery: jest.fn(), useUpdateFeedbackCaseMutation: jest.fn(), useRetryFeedbackNotificationMutation: jest.fn(), useSendPreviewFeedbackMutation: jest.fn() },
}));

const ref = 'FB-000000000000000000000001';
const row = { reference: ref, category:'suggestion', state:'new', receivedAt:'2026-12-12T12:00:00Z',
  emailState:'failed', message:'Synthetic case text', tableLabel:'Table 12', orderReference:'Synthetic order' };
const refetch = jest.fn();
const retry = jest.fn();
const update = jest.fn();
const sendPreview = jest.fn();
const query = value => staffApi.useFeedbackInboxQuery.mockReturnValue({
  refetch, currentData: { venueName:'Bistro', hasMore:false, cases:[row] }, ...value,
});
beforeEach(() => {
  query({});
  update.mockReset();
  staffApi.useUpdateFeedbackCaseMutation.mockReturnValue([update, { isLoading:false }]);
  sendPreview.mockReset();
  staffApi.useSendPreviewFeedbackMutation.mockReturnValue([sendPreview,{ isLoading:false }]);
  staffApi.useRetryFeedbackNotificationMutation.mockReturnValue([retry,{ isLoading:false }]);
});

test('searches by reference and can return to the latest cases', () => {
  query({currentData:{cases:[],hasMore:false}});
  render(<FeedbackInboxPanel venue="bistro" initialReference={ref} />);
  expect(screen.getByText('No case matches this reference.')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Find case'}));
  expect(refetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Show latest cases'}));
  expect(screen.getByText('No feedback yet.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Find case by reference'),{target:{value:' '+ref}});
  fireEvent.click(screen.getByRole('button',{name:'Find case'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith({venue:'bistro',reference:ref},
    {pollingInterval:15000,skipPollingIfUnfocused:true});
});

test('reuses a retry key after an uncertain response and keeps the same case', async () => {
  retry.mockReturnValueOnce({unwrap:async()=>{throw Error('uncertain');}})
    .mockReturnValueOnce({unwrap:async()=>({accepted:true})});
  render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  expect(screen.queryByText('Synthetic case text')).not.toBeInTheDocument();
  expect(screen.queryByText('Table: Table 12')).not.toBeInTheDocument();
  expect(screen.queryByText('Order reference: Synthetic order')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Retry notification'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm');
  fireEvent.click(screen.getByRole('button',{name:'Retry notification'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Notification request recorded');
  expect(retry.mock.calls[0][0]).toEqual({venue:'bistro',reference:ref,key:retry.mock.calls[1][0].key});
});

test('hides prior feedback after access is lost and does not retry a resolved case', () => {
  query({currentData:{hasMore:true,nextCursor:'older',cases:[{...row,state:'resolved',emailState:'failed'}]}});
  const view=render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  expect(screen.getByRole('button',{name:'Older cases'})).toBeVisible();
  expect(screen.queryByRole('button',{name:'Retry notification'})).not.toBeInTheDocument();
  query({isError:true,error:{data:{message:'Access denied'}}});
  view.rerender(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  expect(screen.getByRole('alert')).toHaveTextContent('Access denied');
  expect(screen.queryByText('Synthetic case text')).not.toBeInTheDocument();
});

test('opens notification triage, pages older failures, and returns to latest cases', () => {
  query({currentData:{cases:[],hasMore:false}});
  const view = render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  fireEvent.click(screen.getByRole('button',{name:'Notifications needing attention'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith(
    {venue:'bistro',reference:'',view:'attention',cursor:''}, expect.any(Object));
  query({currentData:{cases:[row],hasMore:true,nextCursor:'older-fixture'}});
  view.rerender(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  expect(screen.getByRole('button',{name:'Retry notification'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Older notifications'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith(
    {venue:'bistro',reference:'',view:'attention',cursor:'older-fixture'}, expect.any(Object));
  fireEvent.click(screen.getByRole('button',{name:'Newest notifications'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith(
    {venue:'bistro',reference:'',view:'attention',cursor:''}, expect.any(Object));
  fireEvent.click(screen.getByRole('button',{name:'Show latest cases'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith({venue:'bistro',reference:''}, expect.any(Object));
});


test('sends only the selected pending case when the server enables Preview testing', async () => {
  const queued = { ...row, emailState:'queued' };
  const other = { ...queued, reference:'FB-000000000000000000000002' };
  query({currentData:{cases:[queued,other],hasMore:false}});
  const view = render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  expect(screen.queryByRole('button',{name:/Send test email/})).not.toBeInTheDocument();
  query({currentData:{previewSend:true,cases:[queued,other],hasMore:false}});
  view.rerender(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  sendPreview.mockReturnValueOnce({unwrap:async()=>({processed:true})});
  fireEvent.click(screen.getByRole('button',{name:`Send test email for ${ref}`}));
  expect(await screen.findByRole('status')).toHaveTextContent('Check the notification status and the test inbox.');
  expect(sendPreview).toHaveBeenCalledTimes(1);
  expect(sendPreview).toHaveBeenCalledWith({venue:'bistro',reference:ref});
});

test('opens authorised case details from a metadata-only list', () => {
  render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  expect(screen.queryByText('Synthetic case text')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: `Open case ${ref}` }));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith(
    { venue: 'bistro', reference: ref }, expect.any(Object));
  expect(screen.getByRole('region', { name: 'Case detail' })).toHaveTextContent('Synthetic case text');
  expect(screen.getByText('Table: Table 12')).toBeVisible();
  expect(screen.getByText('Order reference: Synthetic order')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Show latest cases' }));
  expect(screen.queryByText('Synthetic case text')).not.toBeInTheDocument();
});

test('filters case metadata by status before paging and returns to the unfiltered inbox', () => {
  render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  fireEvent.click(screen.getByRole('button', { name: 'Assigned', exact: true }));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith({ venue:'bistro', reference:'', state:'assigned' }, expect.any(Object));
  expect(screen.queryByText('Synthetic case text')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All', exact: true }));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith({ venue:'bistro', reference:'' }, expect.any(Object));
});

test('requires explicit confirmation of a reviewed summary and keeps closure unavailable by default', async () => {
  query({ currentData:{ cases:[{ ...row, caseVersion:2, assignee:'QA manager', state:'assigned' }], hasMore:false } });
  const view = render(<FeedbackInboxPanel venue="bistro" initialReference={ref} />);
  expect(screen.getByText('Closure is unavailable until the separate erasure ledger is configured and verified.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm and close' })).not.toBeInTheDocument();
  query({ currentData:{ cases:[{ ...row, caseVersion:2, assignee:'QA manager', state:'assigned' }], hasMore:false, closureEnabled:true } });
  view.rerender(<FeedbackInboxPanel venue="bistro" initialReference={ref} />);
  const summary = 'The kitchen reviewed its temperature checks.';
  fireEvent.change(screen.getByRole('textbox', { name:'Reviewed anonymised summary' }), { target:{ value:summary } });
  fireEvent.click(screen.getByRole('button', { name:'Review and close case' }));
  const confirm = screen.getByRole('button', { name:'Confirm and close' });
  expect(confirm).toBeDisabled();
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name:/contains no identifying details/ }));
  update.mockReturnValue({unwrap:async()=>({caseVersion:4,state:'resolved'})});
  fireEvent.click(confirm);
  expect(await screen.findByText('Closure verified.')).toBeVisible();
  expect(update).toHaveBeenCalledWith({venue:'bistro',reference:ref,version:2,body:{kind:'close',summary,confirmed:true}});
  query({ currentData:{ cases:[{ ...row, state:'resolved', message:summary, tableLabel:'', orderReference:'' }], hasMore:false } });
  view.rerender(<FeedbackInboxPanel venue="bistro" initialReference={ref} />);
  expect(screen.getByRole('region',{name:'Resolved case record'})).toHaveTextContent(summary);
  expect(screen.queryByText('Synthetic case text')).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Retry notification'})).not.toBeInTheDocument();
});

test('saves a responsible manager with both the case and roster versions', async () => {
  const manager = { id:'s33-manager',version:3,name:'QA Manager',role:'Manager' };
  query({currentData:{cases:[{...row,caseVersion:1}],assignees:[manager],hasMore:false}});
  update.mockReturnValue({unwrap:async()=>({caseVersion:2,state:'assigned'})});
  render(<FeedbackInboxPanel venue="bistro" initialReference={ref} />);
  fireEvent.change(screen.getByRole('combobox',{name:'Responsible manager'}),{target:{value:manager.id}});
  fireEvent.click(screen.getByRole('button',{name:'Save assignment'}));
  expect(await screen.findByText('Assignment saved.')).toBeVisible();
  expect(update).toHaveBeenCalledWith({venue:'bistro',reference:ref,version:1,
    body:{kind:'assign',assigneeId:manager.id,assigneeVersion:3}});
});

test('closure pending stays selected when paging through cases', () => {
  query({currentData:{cases:[row],hasMore:true,nextCursor:'next'}});
  render(<FeedbackInboxPanel venue="bistro" initialReference="" />);
  fireEvent.click(screen.getByRole('button',{name:'Closure pending'}));
  fireEvent.click(screen.getByRole('button',{name:'Older cases'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith(
    {venue:'bistro',reference:'',state:'closing',cursor:'next'},expect.any(Object));
  fireEvent.click(screen.getByRole('button',{name:'Newest cases'}));
  expect(staffApi.useFeedbackInboxQuery).toHaveBeenLastCalledWith(
    {venue:'bistro',reference:'',state:'closing'},expect.any(Object));
});
