import { createContext, useContext } from 'react';

/** Lets any page open the detail/create/edit dialogs (rendered once in AppLayout) and refetch after changes. */
export const BookingsContext = createContext(null);
export const useBookingsUI = () => useContext(BookingsContext);
