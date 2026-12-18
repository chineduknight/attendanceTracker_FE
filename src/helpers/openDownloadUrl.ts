/**
 * Hands a download URL to the browser, which downloads the file itself.
 *
 * The server answers it as an attachment, so the page stays where it is and
 * the file is saved under the server's name (Content-Disposition), which
 * every browser honours, unlike the name given to a file saved from a blob.
 * A separate module so tests can observe it (jsdom cannot navigate).
 */
export const openDownloadUrl = (url: string): void => {
  window.location.assign(url);
};
