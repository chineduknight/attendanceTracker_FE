import { act, renderHook, waitFor } from "@testing-library/react";
import { AxiosRequestConfig } from "axios";
import axiosInstance from "services/api";
import useGlobalStore, { EMPTY_USER } from "zStore";
import {
  FINANCIAL_REPORT_EXPORT_TIMEOUT_MS,
  useFinancialReportDownload,
} from "hooks/useFinancialReportDownload";
import { openDownloadUrl } from "helpers/openDownloadUrl";

// The real shared instance; only the API base is pinned (.env is not in git).
jest.mock("services/api", () => {
  const actual = jest.requireActual("services/api");
  return { __esModule: true, ...actual, default: actual.default, baseURL: "https://api.example.test/api" };
});
jest.mock("helpers/openDownloadUrl", () => ({ openDownloadUrl: jest.fn() }));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn() } }));

const PERIOD = { from: "2026-09-01", to: "2026-09-30" };
const API = "https://api.example.test/api";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2ln";
const downloadPath = (organisationId = "org1") =>
  `/finance/${organisationId}/ledger/reports/financial/download?token=${TOKEN}`;

/**
 * The real shared instance (with its interceptors), with only the transport
 * replaced: what reaches the adapter is what would go on the wire.
 */
const adapter = jest.fn<Promise<unknown>, [AxiosRequestConfig]>();
const originalAdapter = axiosInstance.defaults.adapter;

const ok = (config: AxiosRequestConfig, data: unknown) => ({
  data,
  status: 200,
  statusText: "OK",
  headers: { "content-type": "application/json; charset=utf-8" },
  config,
  request: {},
});
// What the server answers for a link.
const issued = (config: AxiosRequestConfig, organisationId = "org1") =>
  ok(config, {
    data: {
      downloadPath: downloadPath(organisationId),
      fileName: "ignored-by-the-app.pdf",
      expiresAt: "2026-09-30T10:05:00.000Z",
    },
  });

const refusal = (config: AxiosRequestConfig, status: number, body: Record<string, string>) =>
  Promise.reject(
    Object.assign(new Error(`Request failed with status code ${status}`), {
      config,
      isAxiosError: true,
      response: {
        status,
        headers: { "content-type": "application/json; charset=utf-8" },
        data: body,
        config,
      },
    }),
  );

beforeAll(() => {
  axiosInstance.defaults.adapter = adapter as unknown as typeof originalAdapter;
});

afterAll(() => {
  axiosInstance.defaults.adapter = originalAdapter;
  useGlobalStore.setState({ user: EMPTY_USER });
});

beforeEach(() => {
  useGlobalStore.setState({ user: { ...EMPTY_USER, id: "officer-1", token: "secret-token" } });
});

const render = (organisationId = "org1") =>
  renderHook(() => useFinancialReportDownload(organisationId, PERIOD));

describe("useFinancialReportDownload", () => {
  it("asks for a link through the authenticated instance, then lets the browser download it", async () => {
    adapter.mockImplementation(async (config) => issued(config));
    const { result } = render();
    await act(() => result.current.download("xlsx"));

    expect(adapter).toHaveBeenCalledTimes(1);
    const config = adapter.mock.calls[0][0];
    expect(config.method).toBe("post");
    expect(config.url).toBe("/finance/org1/ledger/reports/financial/download-link");
    expect(JSON.parse(config.data as string)).toEqual({ from: "2026-09-01", to: "2026-09-30", format: "xlsx" });
    expect(config.url).not.toContain("secret-token");
    expect((config.headers as Record<string, string>).Authorization).toBe("Bearer secret-token");
    expect(config.responseType).toBeUndefined();
    expect(config.timeout).toBe(FINANCIAL_REPORT_EXPORT_TIMEOUT_MS);

    // The browser downloads it itself: the server's file name, in every browser.
    expect(openDownloadUrl).toHaveBeenCalledTimes(1);
    expect(openDownloadUrl).toHaveBeenCalledWith(`${API}${downloadPath()}`);
    expect(result.current.startedFileName).toBe("Financial_Report_2026-09-01_to_2026-09-30.xlsx");
    expect(result.current.active).toBeNull();
    expect(result.current.failure).toBeNull();
  });

  it("sends the chosen layout only for the PDF, and names a category PDF as the server does", async () => {
    adapter.mockImplementation(async (config) => issued(config));
    const { result } = render();
    await act(() => result.current.download("pdf"));
    expect(JSON.parse(adapter.mock.calls[0][0].data as string)).toEqual({
      from: "2026-09-01",
      to: "2026-09-30",
      format: "pdf",
      layout: "transactions",
    });
    expect(result.current.startedFileName).toBe("Financial_Report_2026-09-01_to_2026-09-30.pdf");

    await act(() => result.current.download("pdf", "categories"));
    expect(JSON.parse(adapter.mock.calls[1][0].data as string)).toMatchObject({ format: "pdf", layout: "categories" });
    expect(result.current.startedFileName).toBe("Financial_Report_2026-09-01_to_2026-09-30_by_category.pdf");
  });

  it("never sends a layout with the workbook", async () => {
    adapter.mockImplementation(async (config) => issued(config));
    const { result } = render();
    await act(() => result.current.download("xlsx", "categories"));
    expect(JSON.parse(adapter.mock.calls[0][0].data as string)).toEqual({
      from: "2026-09-01",
      to: "2026-09-30",
      format: "xlsx",
    });
  });

  it("scopes the request to the organisation", async () => {
    adapter.mockImplementation(async (config) => issued(config, "org2"));
    const { result } = render("org2");
    await act(() => result.current.download("xlsx"));
    expect(adapter.mock.calls[0][0].url).toBe("/finance/org2/ledger/reports/financial/download-link");
    expect(openDownloadUrl).toHaveBeenCalledWith(`${API}${downloadPath("org2")}`);
  });

  it.each([
    ["no link", { data: {} }],
    ["another organisation's link", { data: { downloadPath: downloadPath("org2") } }],
    ["a link to somewhere else", { data: { downloadPath: `https://evil.test${downloadPath()}` } }],
  ])("opens nothing when the answer has %s", async (_label, body) => {
    adapter.mockImplementation(async (config) => ok(config, body));
    const { result } = render();
    await act(() => result.current.download("xlsx"));
    expect(openDownloadUrl).not.toHaveBeenCalled();
    expect(result.current.startedFileName).toBeNull();
    expect(result.current.failure).toMatchObject({
      format: "xlsx",
      message: "The server didn't send a download link for the Excel file, so nothing was downloaded.",
      retryable: true,
    });
  });

  it("shows the server's refusal as sent", async () => {
    adapter.mockImplementation((config) =>
      refusal(config, 422, {
        error: "This report is incomplete, so it cannot be exported as a financial statement. Cash box has no known balance.",
        code: "REPORT_INCOMPLETE",
      }),
    );
    const { result } = render();
    await act(() => result.current.download("xlsx"));
    expect(openDownloadUrl).not.toHaveBeenCalled();
    expect(result.current.failure).toEqual({
      format: "xlsx",
      layout: null,
      code: "REPORT_INCOMPLETE",
      retryable: false,
      message:
        "This report is incomplete, so it cannot be exported as a financial statement. Cash box has no known balance.",
    });
  });

  it("stops offering the PDF once the server says it is disabled", async () => {
    adapter.mockImplementation((config) =>
      refusal(config, 503, {
        error: "PDF downloads of the financial report are not available on this server. Download the Excel workbook instead.",
        code: "REPORT_PDF_DISABLED",
      }),
    );
    const { result } = render();
    await act(() => result.current.download("pdf"));
    expect(result.current.pdfRefused).toBe(true);
    expect(result.current.failure).toMatchObject({ code: "REPORT_PDF_DISABLED", retryable: false });
  });

  it("leaves a 401 to the global sign-out and shows nothing of its own", async () => {
    adapter.mockImplementation((config) => refusal(config, 401, { error: "Session expired." }));
    const { result } = render();
    await act(() => result.current.download("xlsx"));
    expect(useGlobalStore.getState().user).toEqual(EMPTY_USER);
    expect(result.current.failure).toBeNull();
    expect(result.current.active).toBeNull();
    expect(openDownloadUrl).not.toHaveBeenCalled();
  });

  it("starts one request at a time", async () => {
    let finish: (value: unknown) => void = () => undefined;
    adapter.mockImplementation(
      (config) =>
        new Promise((resolve) => {
          finish = () => resolve(issued(config));
        }),
    );
    const { result } = render();
    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.download("xlsx");
      void result.current.download("xlsx");
      void result.current.download("pdf");
    });
    await waitFor(() => expect(result.current.active).toBe("xlsx"));
    expect(adapter).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(undefined);
      await first;
    });
    expect(result.current.active).toBeNull();
    expect(openDownloadUrl).toHaveBeenCalledTimes(1);
  });

  it("cancels the link request when the screen goes away, and opens nothing", async () => {
    // The global interceptor logs the cancellation's sanitised code.
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    let finish: () => void = () => undefined;
    adapter.mockImplementation(
      (config) =>
        new Promise((resolve) => {
          finish = () => resolve(issued(config));
        }),
    );
    const { result, unmount } = render();
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.download("xlsx");
    });
    await waitFor(() => expect(adapter).toHaveBeenCalledTimes(1));
    unmount();
    expect(adapter.mock.calls[0][0].signal?.aborted).toBe(true);
    finish();
    await pending;
    expect(openDownloadUrl).not.toHaveBeenCalled();
  });
});
