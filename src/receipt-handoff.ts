import {createReceiptHandoff} from './domain/receipt-handoff';
import type {ReceiptFile} from './receipt-file';
export const receiptHandoff=createReceiptHandoff<ReceiptFile>();
