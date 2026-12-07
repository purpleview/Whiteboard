/**
 * @jest-environment jsdom
 */
import "../../test/dom";

const mockMain = jest.fn();

// index.js pulls in the jQuery UI widgets and the style sheets for the bundle
jest.mock("jquery-ui/ui/core", () => ({}));
jest.mock("jquery-ui/ui/widgets/draggable", () => ({}));
jest.mock("jquery-ui/ui/widgets/resizable", () => ({}));
jest.mock("jquery-ui-rotatable/jquery.ui.rotatable", () => ({}));
jest.mock("jquery-ui/themes/base/resizable.css", () => ({}));
jest.mock("../css/main.css", () => ({}));
jest.mock("./icons", () => ({}));
jest.mock("./main", () => ({ __esModule: true, default: mockMain }));

test("Starts the application once the document is ready", async () => {
    require("./index");
    // jQuery runs ready handlers asynchronously, even when the document is already loaded
    await new Promise((resolve) => $(resolve));

    expect(mockMain).toHaveBeenCalledTimes(1);
});
