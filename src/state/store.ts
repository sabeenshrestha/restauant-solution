import { configureStore } from '@reduxjs/toolkit';
import { staffApi } from './staff-api.ts';

export function makeStaffStore(scope: string) {
  return configureStore({
    reducer: { [staffApi.reducerPath]: staffApi.reducer },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ thunk: { extraArgument: scope } }).concat(staffApi.middleware),
    devTools: process.env.NODE_ENV !== 'production',
  });
}
