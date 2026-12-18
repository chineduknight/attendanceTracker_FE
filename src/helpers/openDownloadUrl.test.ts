import { openDownloadUrl } from "helpers/openDownloadUrl";

describe("openDownloadUrl", () => {
  it("navigates the current page to the URL (an attachment, so the page stays)", () => {
    const assign = jest.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    try {
      openDownloadUrl("https://api.example.test/api/finance/o/ledger/reports/financial/download?token=t");
      expect(assign).toHaveBeenCalledWith("https://api.example.test/api/finance/o/ledger/reports/financial/download?token=t");
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});
