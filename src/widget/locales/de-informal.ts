import type { WidgetStrings } from '../i18n';
import { de } from './de';

// Informal German ("du"), selected with data-formality="informal".
// Only texts that address the reader differ from the formal dictionary.
export const deInformal: WidgetStrings = {
  ...de,
  // Install prompt
  apiUnreachableMessage:
    'Die BugDrop-API ist nicht erreichbar. Überprüfe deine Netzwerkverbindung oder die URL des Script-Tags.',
  // Welcome screen
  welcomeTitle: 'Teile dein Feedback',
  welcomeHeadline: 'Hilf uns, besser zu werden, indem du deine Meinung teilst',
  welcomeBodyLine1: 'Melde Fehler, schlage Funktionen vor oder hinterlasse Feedback.',
  welcomeBodyLine2: 'Du kannst optional kommentierte Screenshots hinzufügen.',
  // Feedback form
  namePlaceholder: 'Dein Name',
  emailPlaceholder: 'deine@email.de',
  prefilledEmailDisclosure:
    'Diese E-Mail-Adresse wird in das GitHub-Issue aufgenommen, wenn du sie stehen lässt. Du kannst sie ändern oder löschen.',
  descriptionPlaceholder: 'Gib weitere Details, Schritte zur Reproduktion oder Kontext an...',
  screenshotAutoNote:
    'Diese Website hängt beim Absenden automatisch einen Screenshot der gesamten Seite an, ohne eine Vorschau anzuzeigen. Überprüfe deine Seite vor dem Senden auf sensible Informationen.',
  // Uploads
  uploadTooMany: (max: number) =>
    `Lade bis zu ${max} Dateien hoch. Entferne eine Datei, bevor du eine weitere hinzufügst.`,
  uploadUnsupportedType:
    'Dieser Dateityp wird nicht unterstützt. Lade ein Bild, ein PDF oder ein kurzes Video hoch.',
  uploadTooLarge: (maxSize: string) =>
    `Die Datei ist zu groß. Lade Dateien bis zu ${maxSize} hoch.`,
  uploadReadError: 'Diese Datei konnte nicht gelesen werden. Versuch es mit einer anderen.',
  // Submission
  rateLimited: (minutes: number) =>
    `Zu viele Übermittlungen. Bitte versuch es in ${minutes} Minute${minutes === 1 ? '' : 'n'} erneut.`,
  networkError: 'Netzwerkfehler. Bitte überprüfe deine Verbindung.',
  submissionErrors: {
    ...de.submissionErrors,
    INVALID_JSON: 'Ungültige Anfrage. Bitte versuch es erneut.',
    INVALID_SUBMITTER: 'Name oder E-Mail-Adresse sind ungültig. Bitte prüfe deine Angaben.',
    INVALID_APP_VERSION: 'Die App-Version ist ungültig. Bitte wende dich an den Websitebetreiber.',
    INVALID_SCREENSHOT: 'Der Screenshot ist ungültig. Bitte erstelle ihn erneut.',
    SCREENSHOT_TOO_LARGE: 'Der Screenshot ist zu groß. Bitte wähle einen kleineren Bereich.',
    INVALID_ATTACHMENT: 'Ein Anhang ist ungültig. Bitte entferne ihn und versuch es erneut.',
    TOO_MANY_ATTACHMENTS: 'Zu viele Anhänge. Bitte entferne einige Dateien.',
    UNSUPPORTED_ATTACHMENT_TYPE: 'Ein Dateityp wird nicht unterstützt. Bitte entferne die Datei.',
    ATTACHMENT_TOO_LARGE: 'Ein Anhang ist zu groß. Bitte entferne ihn.',
    INVALID_REPOSITORY: 'Das Repository ist ungültig. Bitte wende dich an den Websitebetreiber.',
    REPOSITORY_NOT_ALLOWED:
      'Dieses Repository kann kein Feedback empfangen. Bitte wende dich an den Websitebetreiber.',
    AUTH_REQUIRED:
      'Autorisierung fehlgeschlagen. Bitte lade die Seite neu oder wende dich an den Websitebetreiber.',
    ISSUE_CREATION_FAILED:
      'Das Issue konnte nicht erstellt werden. Bitte versuch es später erneut.',
  },
  // Success modal
  feedbackSubmittedMessage: 'Dein Feedback wurde erfolgreich gesendet.',
  // Screenshot options
  chooseWhatToCapture: 'Wähle aus, was erfasst werden soll:',
  viewportRedactionWarning:
    'Bei der Erfassung des sichtbaren Bereichs über den Browser können private Felder nicht automatisch maskiert werden. Wähle „Element auswählen“, um die automatische Maskierung beizubehalten, oder überprüfe und verdecke sensible Bereiche vor dem Senden.',
  redactionReviewNote:
    'Diese Website hat einige Felder zur Schwärzung markiert. Überprüfe den Screenshot vor dem Senden.',
  pageTooComplexViewportNote:
    'Diese Seite ist zu komplex für eine vollständige Erfassung oder eine Bereichserfassung. Erfasse stattdessen den sichtbaren Bereich oder wähle ein bestimmtes Element aus.',
  pageTooComplexElementNote:
    'Diese Seite ist zu komplex für eine vollständige Erfassung oder eine Bereichserfassung. Wähle stattdessen ein bestimmtes Element aus.',
  // Element & area pickers
  areaPickerInstruction: 'Ziehe eine Auswahl um den zu erfassenden Bereich',
  areaPickerRedactionInstruction:
    'Ziehe eine Auswahl um den zu erfassenden Bereich. Markierte private Felder können maskiert werden, wenn sie darin enthalten sind.',
  elementPickerInstruction: 'Klicke auf ein beliebiges Element, um es zu erfassen',
  elementPickerTouchInstruction: 'Tippe auf ein beliebiges Element, um es zu erfassen',
  // Capture loading & failures
  maskFailureMessage:
    'Die automatische Schwärzung privater Felder konnte nicht angewendet werden. Zum Schutz deiner Daten wurde dieser Screenshot verworfen. Du kannst dein Feedback weiterhin ohne Screenshot senden.',
  // Annotation step
  reviewInstruction: 'Prüfe den Screenshot vor dem Senden. Du kannst ihn noch bearbeiten.',
  retakeConfirmMessage: 'Deine Änderungen an diesem Screenshot gehen verloren.',
  viewportRedactionUnavailableNote:
    'Bei diesem über den Browser erfassten sichtbaren Bereich konnten private Felder nicht automatisch maskiert werden. Überprüfe und verdecke sensible Bereiche vor dem Senden.',
  redactionCountNote: (count: number) =>
    count === 1
      ? `${count} privates Element wurde zur Schwärzung in diesem Screenshot markiert. Überprüfe ihn vor dem Senden.`
      : `${count} private Elemente wurden zur Schwärzung in diesem Screenshot markiert. Überprüfe ihn vor dem Senden.`,
  redactionLimitationsNote:
    'BugDrop hat nur die gemessenen markierten Bereiche abgedeckt. Es untersucht keine Pixel innerhalb eingebetteter oder gerenderter Inhalte wie iFrames, Canvas, Bildern, SVGs, Videos, CSS-Hintergründen oder benutzerdefinierten Steuerelementen. Stelle vor dem Senden sicher, dass das schwarze Feld den sensiblen Bereich vollständig abdeckt, oder nimm den Screenshot nach Markierung eines größeren Bereichs erneut auf.',
  annotationInstruction:
    'Stelle vor dem Senden sicher, dass keine sensiblen Informationen sichtbar sind. Verdecke sensible Bereiche vor dem Absenden. Schwärzungen werden dauerhaft in das hochgeladene Bild eingebettet.',
  selectedElementNote: (linkHtml: string) =>
    `Brauchst du mehr umgebenden Kontext? Passe ${linkHtml} im BugDrop-Script-Tag an.`,
};
