import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { RunnerAssignmentPanel } from '../../../src/app/staff/venues/[venue]/runner-assignment-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { useRunnerAssignmentsQuery: jest.fn(), useAssignRunnerMutation: jest.fn() },
}));
const refetch = jest.fn();
const save = jest.fn();
const table = { id:'t12',label:'Table 12',floor:'Upstairs',version:0,status:'unassigned' };
const runner = { id:'runner-one',version:1,name:'Sam' };
const set = (data, meta = {}) => staffApi.useRunnerAssignmentsQuery.mockReturnValue({ refetch,currentData:data,...meta });
beforeEach(() => {
  set({canManage:true,runners:[runner],tables:[table]});
  staffApi.useAssignRunnerMutation.mockReturnValue([save,{isLoading:false}]);
});
afterEach(()=>jest.restoreAllMocks());

test('manager assigns a table with the selected roster and table revisions', async () => {
  save.mockReturnValue({unwrap:async()=>({version:1})});
  const v=render(<RunnerAssignmentPanel venue="bistro" manage />);
  const button=screen.getByRole('button',{name:'Save assignment'});
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Runner for Table 12/),{target:{value:runner.id}});
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(await screen.findByRole('status')).toHaveTextContent('Assignment saved.');
  expect(save).toHaveBeenCalledWith({venue:'bistro',table:'t12',version:0,body:{runnerId:runner.id,runnerVersion:1}});
  set({canManage:true,runners:[runner],tables:[{...table,version:1,runnerId:runner.id,status:'assigned'}]});
  v.rerender(<RunnerAssignmentPanel venue="bistro" manage />);
  expect(screen.getByText('Sam',{selector:'p'})).toBeVisible();
});

test('manager cannot save a draft after the handover revision changes', () => {
  const v=render(<RunnerAssignmentPanel venue="bistro" manage />);
  fireEvent.change(screen.getByLabelText(/Runner for Table 12/),{target:{value:runner.id}});
  set({canManage:true,runners:[],tables:[{...table,version:1}]});
  v.rerender(<RunnerAssignmentPanel venue="bistro" manage />);
  expect(screen.getByRole('alert')).toHaveTextContent(/Discard the edit and select again/);
  expect(screen.getByRole('option',{name:'Runner no longer available'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Save assignment'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Discard edit'}));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});

test('manager can clear an obsolete assignment and sees failure without losing the draft', async () => {
  save.mockReturnValueOnce({unwrap:async()=>{throw Error('uncertain');}})
    .mockReturnValueOnce({unwrap:async()=>({version:1})});
  set({canManage:true,runners:[],tables:[{...table,previousRunnerUnavailable:true}]});
  render(<RunnerAssignmentPanel venue="bistro" manage />);
  fireEvent.click(screen.getByRole('button',{name:'Select clear assignment'}));
  fireEvent.click(screen.getByRole('button',{name:'Save assignment'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t confirm');
  fireEvent.click(screen.getByRole('button',{name:'Save assignment'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Assignment cleared.');
  expect(save).toHaveBeenLastCalledWith({venue:'bistro',table:'t12',version:0,body:{runnerId:null,runnerVersion:null}});
});

test('runner reads only assignment statuses, and stale data is hidden on a failed read', () => {
  const assigned={canManage:false,runners:[],tables:[
    {...table,status:'mine'},{...table,id:'t13',label:'Table 13',status:'assigned'},{...table,id:'t14',label:'Table 14'},
  ]};
  set(assigned);
  const v=render(<RunnerAssignmentPanel venue="bistro" manage={false} />);
  expect(screen.getByText('Assigned to you')).toBeVisible();
  expect(screen.getByText('Assigned to another runner')).toBeVisible();
  expect(screen.getByText('Unassigned')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Save assignment'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Refresh assignments'}));
  expect(refetch).toHaveBeenCalledTimes(1);
  set(assigned,{isError:true,error:{data:{message:'Runner access ended'}}});
  v.rerender(<RunnerAssignmentPanel venue="bistro" manage={false} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Runner access ended');
  expect(screen.queryByText('Assigned to you')).not.toBeInTheDocument();
});
