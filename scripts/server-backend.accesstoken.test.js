// Backend with an access token and WebDAV enabled (see server-backend.test.js for the defaults)

// The info service broadcasts on an interval that would keep Jest from exiting
jest.mock("./services/WhiteboardInfoBackendService", () => ({
    start: jest.fn(),
    join: jest.fn(),
    leave: jest.fn(),
    setScreenResolution: jest.fn(),
}));
// webdav is an ES module that Jest cannot require
jest.mock("webdav", () => ({ createClient: jest.fn() }));

const { once } = require("events");
const fs = require("fs");
const path = require("path");
const { Writable } = require("stream");
const { io } = require("socket.io-client");
const { createClient } = require("webdav");
const config = require("./config/config");
const startBackendServer = require("./server-backend");
const ReadOnlyBackendService = require("./services/ReadOnlyBackendService");
const WhiteboardInfoBackendService = require("./services/WhiteboardInfoBackendService");

const ACCESS_TOKEN = "secret";
// 8 bytes, the signature of a PNG file
const PNG_BASE64 = "iVBORw0KGgo=";

let server;
let baseUrl;
const sockets = [];

function get(route, params) {
    return fetch(`${baseUrl}/api/${route}?${new URLSearchParams(params)}`);
}

function upload(fields) {
    return fetch(`${baseUrl}/api/upload`, {
        method: "POST",
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(2000),
    });
}

function uploadDir(wid) {
    return path.join("public", "uploads", ReadOnlyBackendService.getReadOnlyId(wid));
}

function connect() {
    const socket = io(baseUrl, { path: "/ws-api", transports: ["websocket"] });
    sockets.push(socket);
    socket.received = [];
    socket.onAny((event, ...args) => socket.received.push([event, ...args]));
    return socket;
}

async function joinWhiteboard(wid) {
    const socket = connect();
    socket.wid = wid;
    await flush(socket);
    socket.received.length = 0;
    return socket;
}

// a round trip that is answered only after the server handled all earlier events of the client
async function flush(socket) {
    const config = once(socket, "whiteboardConfig");
    socket.emit("joinWhiteboard", { wid: socket.wid, at: ACCESS_TOKEN });
    await config;
}

function receivedEvents(socket, name) {
    return socket.received.filter(([event]) => event === name).map(([, ...args]) => args);
}

beforeAll(async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    config.backend.accessToken = ACCESS_TOKEN;
    config.backend.enableWebdav = true;
    server = startBackendServer(0);
    await once(server, "listening");
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    console.log.mockRestore();
});

afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.close());
    jest.clearAllMocks();
});

describe("REST API", () => {
    test.each([
        ["without", {}],
        ["with a wrong", { at: "guess" }],
    ])("Answers 401 to loadwhiteboard %s access token", async (name, token) => {
        const res = await get("loadwhiteboard", { wid: "token-load", ...token });

        expect(res.status).toBe(401);
        expect(await res.text()).toBe("");
    });

    test("Returns the whiteboard with the access token", async () => {
        const res = await get("loadwhiteboard", { wid: "token-load", at: ACCESS_TOKEN });

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual([]);
    });

    test("Answers 401 to getReadOnlyWid without access token", async () => {
        const res = await get("getReadOnlyWid", { wid: "token-readonly" });

        expect(res.status).toBe(401);
        expect(await res.text()).toBe("");
    });

    test("Returns the read-only id with the access token", async () => {
        const res = await get("getReadOnlyWid", { wid: "token-readonly", at: ACCESS_TOKEN });

        expect(await res.text()).toBe(ReadOnlyBackendService.getReadOnlyId("token-readonly"));
    });

    test("Answers 401 to drawToWhiteboard without access token and draws nothing", async () => {
        const wid = "token-draw";

        const res = await get("drawToWhiteboard", { wid, t: "rect", "d[0]": "1" });

        expect(res.status).toBe(401);
        const board = await get("loadwhiteboard", { wid, at: ACCESS_TOKEN });
        expect(await board.json()).toEqual([]);
    });

    test("Draws with the access token", async () => {
        const wid = "token-draw-ok";

        const res = await get("drawToWhiteboard", {
            wid,
            t: "rect",
            "d[0]": "1",
            at: ACCESS_TOKEN,
        });

        expect(await res.text()).toBe("done");
        const board = await get("loadwhiteboard", { wid, at: ACCESS_TOKEN });
        expect(await board.json()).toHaveLength(1);
    });

    test("Answers 401 to an upload without access token and saves nothing", async () => {
        const wid = "token-upload";

        const res = await upload({ wid, imagedata: PNG_BASE64 });

        expect(res.status).toBe(401);
        expect(fs.existsSync(uploadDir(wid))).toBe(false);
    });
});

describe("WebDAV upload", () => {
    const webdavaccess = {
        webdavserver: "https://dav.example.org/remote.php/webdav/",
        webdavpath: "/boards/",
        webdavusername: "anna",
        webdavpassword: "pass",
    };

    function uploadToWebdav(wid, access) {
        return upload({
            wid,
            date: "77",
            imagedata: PNG_BASE64,
            at: ACCESS_TOKEN,
            webdavaccess: JSON.stringify(access),
        });
    }

    test("Copies the saved image into the WebDAV folder", async () => {
        const wid = "webdav-ok";
        const chunks = [];
        const finished = new Promise((resolve) => {
            const client = {
                getDirectoryContents: jest.fn().mockResolvedValue([]),
                createWriteStream: jest.fn(() =>
                    new Writable({
                        write(chunk, encoding, callback) {
                            chunks.push(chunk);
                            callback();
                        },
                    }).on("finish", () => resolve(client))
                ),
            };
            createClient.mockReturnValue(client);
        });

        try {
            const res = await uploadToWebdav(wid, webdavaccess);
            const client = await finished;

            expect(await res.text()).toBe("done");
            expect(createClient).toHaveBeenCalledWith(webdavaccess.webdavserver, {
                username: "anna",
                password: "pass",
            });
            expect(client.getDirectoryContents).toHaveBeenCalledWith("/boards/");
            const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);
            expect(client.createWriteStream).toHaveBeenCalledWith(`/boards/${readOnlyWid}_77.png`);
            expect(Buffer.concat(chunks).toString("base64")).toBe(PNG_BASE64);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Uses the root folder and no credentials when the access data has none", async () => {
        const wid = "webdav-defaults";
        const client = {
            // the folder cannot be read, so nothing is written
            getDirectoryContents: jest.fn().mockRejectedValue(new Error("unauthorized")),
        };
        createClient.mockReturnValue(client);

        try {
            await uploadToWebdav(wid, { unrelated: true });

            expect(createClient).toHaveBeenCalledWith("", { username: "", password: "" });
            expect(client.getDirectoryContents).toHaveBeenCalledWith("/");
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Answers 403 when the WebDAV folder cannot be read", async () => {
        const wid = "webdav-denied";
        createClient.mockReturnValue({
            getDirectoryContents: jest.fn().mockRejectedValue(new Error("unauthorized")),
        });

        try {
            const res = await uploadToWebdav(wid, webdavaccess);

            expect(res.status).toBe(403);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });
});

describe("websocket", () => {
    test("Rejects joining with a wrong access token", async () => {
        const wid = "token-join";
        const socket = connect();
        const rejected = once(socket, "wrongAccessToken");

        socket.emit("joinWhiteboard", { wid, at: "guess" });

        expect(await rejected).toEqual([true]);
        expect(receivedEvents(socket, "whiteboardConfig")).toEqual([]);
        expect(WhiteboardInfoBackendService.join).not.toHaveBeenCalled();
    });

    test("Rejects a drawing with a wrong access token and tells nobody", async () => {
        const wid = "token-ws-draw";
        const sender = await joinWhiteboard(wid);
        const editor = await joinWhiteboard(wid);
        const rejected = once(sender, "wrongAccessToken");

        sender.emit("drawToWhiteboard", { wid, t: "rect", d: [1, 2, 3, 4], at: "guess" });

        expect(await rejected).toEqual([true]);
        await flush(editor);
        expect(receivedEvents(editor, "drawToWhiteboard")).toEqual([]);
        const board = await get("loadwhiteboard", { wid, at: ACCESS_TOKEN });
        expect(await board.json()).toEqual([]);
    });

    test("Forwards a drawing with the access token", async () => {
        const wid = "token-ws-draw-ok";
        const sender = await joinWhiteboard(wid);
        const editor = await joinWhiteboard(wid);

        sender.emit("drawToWhiteboard", { wid, t: "rect", d: [1, 2, 3, 4], at: ACCESS_TOKEN });
        await flush(sender);
        await flush(editor);

        expect(receivedEvents(editor, "drawToWhiteboard")).toHaveLength(1);
    });

    test("Ignores toggleToolbar without access token", async () => {
        const wid = "token-toolbar";
        const agent = await joinWhiteboard(wid);
        const customer = await joinWhiteboard(wid);

        agent.emit("toggleToolbar", { value: true });
        agent.emit("toggleToolbar", { value: false, at: ACCESS_TOKEN });
        await flush(agent);
        await flush(customer);

        expect(receivedEvents(customer, "toggleToolbar")).toEqual([[false]]);
    });

    test("Ignores updateScreenResolution without access token", async () => {
        const wid = "token-resolution";
        const socket = await joinWhiteboard(wid);
        jest.clearAllMocks();

        socket.emit("updateScreenResolution", { windowWidthHeight: { w: 1, h: 1 } });
        socket.emit("updateScreenResolution", {
            windowWidthHeight: { w: 640, h: 480 },
            at: ACCESS_TOKEN,
        });
        await flush(socket);

        const resolutions = WhiteboardInfoBackendService.setScreenResolution.mock.calls.map(
            ([, , resolution]) => resolution
        );
        expect(resolutions).toEqual([{ w: 640, h: 480 }]);
    });
});
