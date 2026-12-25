import { csFeedback, enFeedback } from '../locales/shared-feedback';

const en = {
  ...enFeedback,
  feedbackFormTitle: 'Send feedback',
  closeDialog: 'Close feedback',
  tryAgain: 'Try again',
  plainTextOnly: 'Plain text only. Screenshots and attachments are unavailable.',
  optionalCategory: 'Category (optional)',
  noCategory: 'No category',
  checkResult: 'Check result',
  sendAnotherReport: 'Send another report',
  editFeedback: 'Edit feedback',
  titleRequired: 'Enter a title.',
  titleLimit: 'Title must be at most 256 UTF-8 bytes without control characters.',
  descriptionRequired: 'Enter a description.',
  descriptionLimit: 'Description must be at most 16,384 UTF-8 bytes of text.',
  invalidCategory: 'Select a valid category.',
  richSubmitting: 'Sending feedback. Keep this tab open until delivery is confirmed.',
  held: 'Authorization paused. Close this dialog to approve the report, then reopen it to try again.',
  holdExpired: 'This report is no longer available. Close this dialog to start again.',
  missingText: 'Not provided.',
  submitting: 'Sending feedback. You can return to this window later.',
  delivered: 'Feedback delivered.',
  blocked: 'Feedback is blocked.',
  unavailable: 'Feedback is temporarily unavailable.',
  indeterminateWithSubmission:
    'Delivery could not be confirmed. Do not send a new report. Use Check result.',
  indeterminateWithoutSubmission:
    'Delivery could not be confirmed. Contact the site owner before sending another report.',
  authorizationFailed: 'Unable to authorize. Try again.',
  retryableDelivery: 'Delivery was not confirmed. Try again with this report.',
  forbidden:
    'Feedback was rejected. Ask the site owner to restore access. Your draft is available to edit.',
  rejected: 'Feedback was rejected. Edit your draft before trying again.',
  recoveryBlocked:
    'Feedback is locked because an earlier report may be unresolved or recovery storage is unavailable. Contact the site owner before sending another report.',
  preparationFailed: 'Unable to prepare feedback. Check the fields and try again.',
  receipt: 'Receipt:',
};

export type ManagedStrings = typeof en;

const cs: ManagedStrings = {
  ...csFeedback,
  plainTextOnly: 'Pouze prostý text. Snímky obrazovky ani přílohy nelze přidat.',
  optionalCategory: 'Kategorie (volitelná)',
  noCategory: 'Bez kategorie',
  checkResult: 'Ověřit výsledek',
  sendAnotherReport: 'Odeslat další zpětnou vazbu',
  editFeedback: 'Upravit zpětnou vazbu',
  titleRequired: 'Zadejte název.',
  titleLimit: 'Název smí mít nejvýše 256 bajtů v kódování UTF-8 a nesmí obsahovat řídicí znaky.',
  descriptionRequired: 'Zadejte popis.',
  descriptionLimit: 'Popis smí mít nejvýše 16 384 bajtů textu v kódování UTF-8.',
  invalidCategory: 'Vyberte platnou kategorii.',
  richSubmitting: 'Odesílá se zpětná vazba. Nechte tuto kartu otevřenou až do potvrzení doručení.',
  held: 'Ověření pozastaveno. Zavřete toto okno, schvalte zprávu a znovu ji otevřete.',
  holdExpired: 'Tato zpráva již není dostupná. Zavřete toto okno a začněte znovu.',
  missingText: 'Neuvedeno.',
  submitting: 'Odesílá se zpětná vazba. Do tohoto okna se můžete vrátit později.',
  delivered: 'Zpětná vazba byla doručena.',
  blocked: 'Odeslání zpětné vazby je zablokováno.',
  unavailable: 'Odeslání zpětné vazby je dočasně nedostupné.',
  indeterminateWithSubmission:
    'Doručení se nepodařilo potvrdit. Neodesílejte novou zpětnou vazbu. Použijte tlačítko Ověřit výsledek.',
  indeterminateWithoutSubmission:
    'Doručení se nepodařilo potvrdit. Před dalším odesláním kontaktujte správce webu.',
  authorizationFailed: 'Autorizace se nezdařila. Zkuste to znovu.',
  retryableDelivery: 'Doručení se nepodařilo potvrdit. Zkuste stejnou zpětnou vazbu odeslat znovu.',
  forbidden:
    'Zpětná vazba byla odmítnuta. Požádejte správce webu o obnovení přístupu. Rozepsanou zpětnou vazbu můžete upravit.',
  rejected: 'Zpětná vazba byla odmítnuta. Před dalším pokusem upravte rozepsanou zpětnou vazbu.',
  recoveryBlocked:
    'Odesílání je zablokované. Výsledek dřívějšího odeslání může být nejasný nebo může být úložiště pro obnovení nedostupné. Před dalším odesláním kontaktujte správce webu.',
  preparationFailed: 'Zpětnou vazbu se nepodařilo připravit. Zkontrolujte pole a zkuste to znovu.',
  receipt: 'Potvrzení:',
};

export const managedStrings = { en, cs };
export type ManagedLocale = keyof typeof managedStrings;
