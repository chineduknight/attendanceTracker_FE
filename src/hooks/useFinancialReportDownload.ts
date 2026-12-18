import { useCallback, useEffect, useRef, useState } from "react";
import axiosInstance, { baseURL } from "services/api";
import { financeRequest } from "services/api/request";
import { convertParamsToString } from "helpers/stringManipulations";
import {
  FINANCIAL_REPORT_FORMATS,
  financialReportDownloadUrl,
  financialReportFailure,
  FinancialReportFailure,
  financialReportFileName,
  FinancialReportFormat,
  FinancialReportLayout,
  FinancialReportPeriod,
  readFinancialReportErrorBody,
} from "helpers/financialReport";
import { openDownloadUrl } from "helpers/openDownloadUrl";

/**
 * Generous on purpose: before issuing a link the server reads and checks the
 * whole report from one snapshot, on a small server (Render Free) after a
 * cold start. The server's own read limit is 20 s.
 */
export const FINANCIAL_REPORT_EXPORT_TIMEOUT_MS = 120_000;

export type FinancialReportDownloadFailure = FinancialReportFailure & {
  format: FinancialReportFormat;
  /** The chosen PDF layout, so Try again asks for the same document. */
  layout: FinancialReportLayout | null;
};

/**
 * One Financial Report download at a time, for one organisation and period.
 *
 * The app asks the server for a short-lived download link through the shared
 * Axios instance (bearer token in its header, never the URL; a 401 signs out
 * as everywhere else). The server reads and checks the report first, so its
 * refusals (incomplete, too large, busy, ...) arrive here as JSON and are
 * shown as sent: the books may have changed since the preview. Then the
 * BROWSER opens the link and downloads the file itself, so the file keeps the
 * server's name in every browser; some mobile browsers (Opera, Opera Mini,
 * in-app browsers) drop the name of a file the app saves from a blob.
 * Leaving the screen before the link arrives cancels the request, so an
 * earlier organisation's or period's file is never opened after a switch.
 */
export const useFinancialReportDownload = (
  organisationId: string,
  period: FinancialReportPeriod,
) => {
  const [active, setActive] = useState<FinancialReportFormat | null>(null);
  const [failure, setFailure] = useState<FinancialReportDownloadFailure | null>(null);
  const [startedFileName, setStartedFileName] = useState<string | null>(null);
  // REPORT_PDF_DISABLED is not transient: once refused, the PDF is not offered again.
  const [pdfRefused, setPdfRefused] = useState(false);
  // A ref, not state: a second click in the same tick must not start a second request.
  const inFlight = useRef(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const { from, to } = period;

  const download = useCallback(
    async (format: FinancialReportFormat, layout?: FinancialReportLayout) => {
      if (inFlight.current) return;
      inFlight.current = true;
      const abort = new AbortController();
      controller.current = abort;
      setActive(format);
      setFailure(null);
      setStartedFileName(null);
      // Only the PDF takes a layout; a stray one never reaches the workbook.
      const pdfLayout = format === "pdf" ? layout ?? "transactions" : null;
      const url = convertParamsToString(financeRequest.LEDGER_FINANCIAL_REPORT_DOWNLOAD_LINK, { organisationId });
      try {
        const response = await axiosInstance.post(
          url,
          { from, to, format, ...(pdfLayout ? { layout: pdfLayout } : {}) },
          { timeout: FINANCIAL_REPORT_EXPORT_TIMEOUT_MS, signal: abort.signal },
        );
        if (abort.signal.aborted) return;
        const target = financialReportDownloadUrl(baseURL, organisationId, response.data?.data);
        if (!target) {
          setFailure({
            format,
            layout: pdfLayout,
            code: null,
            retryable: true,
            message: `The server didn't send a download link for the ${FINANCIAL_REPORT_FORMATS[format].label} file, so nothing was downloaded.`,
          });
          return;
        }
        openDownloadUrl(target);
        setStartedFileName(financialReportFileName({ from, to }, format, pdfLayout ?? undefined));
      } catch (error) {
        if (abort.signal.aborted) return;
        const body = await readFinancialReportErrorBody(
          (error as { response?: { data?: unknown } } | null)?.response?.data,
        );
        if (abort.signal.aborted) return;
        const failed = financialReportFailure(error, body);
        if (failed?.code === "REPORT_PDF_DISABLED") setPdfRefused(true);
        if (failed) setFailure({ ...failed, format, layout: pdfLayout });
      } finally {
        inFlight.current = false;
        if (!abort.signal.aborted) setActive(null);
      }
    },
    [organisationId, from, to],
  );

  return { download, active, failure, startedFileName, pdfRefused };
};
