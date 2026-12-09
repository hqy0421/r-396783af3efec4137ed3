import { composeReceipt, receiptFilename } from '../observe/receipt.js';
import { button, el, failMessage } from './elements.js';

function download(receipt) {
  const body = JSON.stringify(receipt, null, 2);
  const blob = new Blob([body], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = el('a');
  link.href = url;
  link.download = receiptFilename(receipt);
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function receiptControl(snapshot, edition) {
  const control = button('Save delivery receipt', () => {
    try {
      download(composeReceipt(snapshot, edition));
    } catch (error) {
      failMessage(error);
    }
  });
  control.disabled = !snapshot.measurementsReady;
  if (snapshot.measurementsReady) {
    control.title = 'Save observed byte intervals, resource timing and column milestones';
  } else if (snapshot.outcome) {
    control.title = 'Collecting resource timing and the write journal';
  } else {
    control.title = 'Wait for this dispatch to end';
  }
  return control;
}
