// The info service broadcasts on an interval that would keep Jest from exiting
jest.mock("./services/WhiteboardInfoBackendService", () => ({
    start: jest.fn(),
    join: jest.fn(),
    leave: jest.fn(),
    setScreenResolution: jest.fn(),
}));
// webdav is an ES module that Jest cannot require; these tests do not use WebDAV
jest.mock("webdav", () => ({ createClient: jest.fn() }));

const { once } = require("events");
const fs = require("fs");
const path = require("path");
const { io } = require("socket.io-client");
const startBackendServer = require("./server-backend");
const ReadOnlyBackendService = require("./services/ReadOnlyBackendService");
const WhiteboardInfoBackendService = require("./services/WhiteboardInfoBackendService");
const s_whiteboard = require("./s_whiteboard");

let server;
let baseUrl;

function base64(text) {
    return Buffer.from(text, "utf8").toString("base64");
}

function fromBase64(text) {
    return Buffer.from(text, "base64").toString("utf8");
}

function loadWhiteboard(wid) {
    return fetch(`${baseUrl}/api/loadwhiteboard?wid=${wid}`).then((res) => res.json());
}

function draw(params) {
    return fetch(`${baseUrl}/api/drawToWhiteboard?${new URLSearchParams(params)}`);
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

// 8 bytes, the signature of a PNG file
const PNG_BASE64 = "iVBORw0KGgo=";

const sockets = [];

/**
 * Connect a client and let it join a whiteboard.
 * @param {string} wid whiteboard id, editable or read-only
 * @returns {Promise<object>} the socket; socket.received lists the events it got after joining
 *     and socket.config is the answer to joining
 */
async function joinWhiteboard(wid) {
    const socket = io(baseUrl, { path: "/ws-api", transports: ["websocket"] });
    sockets.push(socket);
    socket.received = [];
    socket.onAny((event, ...args) => socket.received.push([event, ...args]));
    socket.wid = wid;
    await flush(socket);
    socket.received.length = 0;
    return socket;
}

// A round trip that is answered only after the server handled all earlier events of this
// client. Flush the sender first and then a receiver to be sure the receiver got everything.
async function flush(socket) {
    const config = once(socket, "whiteboardConfig");
    socket.emit("joinWhiteboard", { wid: socket.wid, windowWidthHeight: { w: 100, h: 100 } });
    [socket.config] = await config;
}

function receivedEvents(socket, name) {
    return socket.received.filter(([event]) => event === name).map(([, ...args]) => args);
}

afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.close());
});

beforeAll(async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
    server = startBackendServer(0);
    await once(server, "listening");
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    console.log.mockRestore();
    console.warn.mockRestore();
});

describe("GET /api/health", () => {
    test("Answers 200 without a body", async () => {
        const res = await fetch(`${baseUrl}/api/health`);

        expect(res.status).toBe(200);
        expect(await res.text()).toBe("");
    });
});

describe("GET /api/loadwhiteboard", () => {
    test("Returns an empty list for an unknown whiteboard", async () => {
        expect(await loadWhiteboard("load-unknown")).toEqual([]);
    });

    test("Returns the events of the editable whiteboard for its read-only id", async () => {
        const wid = "load-readonly";
        await draw({ wid, t: "rect", "d[0]": "1", c: "red" });

        const events = await loadWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));

        expect(events).toEqual([{ t: "rect", d: ["1"], c: "red" }]);
    });
});

describe("GET /api/getReadOnlyWid", () => {
    function getReadOnlyWid(wid) {
        return fetch(`${baseUrl}/api/getReadOnlyWid?wid=${wid}`).then((res) => res.text());
    }

    test("Returns the read-only id of a whiteboard", async () => {
        const wid = "readonly-id";

        const readOnlyWid = await getReadOnlyWid(wid);

        expect(readOnlyWid).toBe(ReadOnlyBackendService.getReadOnlyId(wid));
        expect(readOnlyWid).not.toBe(wid);
    });

    test("Returns a read-only id unchanged", async () => {
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId("readonly-id-twice");

        expect(await getReadOnlyWid(readOnlyWid)).toBe(readOnlyWid);
    });
});

describe("GET /api/drawToWhiteboard", () => {
    test("Stores the event and sends it to the whiteboard and its read-only whiteboard", async () => {
        const wid = "rest-broadcast";
        const editor = await joinWhiteboard(wid);
        const viewer = await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));
        const stranger = await joinWhiteboard("rest-broadcast-other");

        const res = await draw({ wid, at: "token", t: "circle", "d[0]": "5", th: "3" });
        await flush(editor);
        await flush(viewer);
        await flush(stranger);

        expect(await res.text()).toBe("done");
        // without the id of the editable whiteboard and the access token: the viewer must
        // learn neither of them
        const event = { t: "circle", d: ["5"], th: "3" };
        expect(receivedEvents(editor, "drawToWhiteboard")).toEqual([[event]]);
        expect(receivedEvents(viewer, "drawToWhiteboard")).toEqual([[event]]);
        expect(receivedEvents(stranger, "drawToWhiteboard")).toEqual([]);
        expect(await loadWhiteboard(wid)).toEqual([
            { at: "token", t: "circle", d: ["5"], th: "3" },
        ]);
    });

    test("Removes markup from all strings of the event", async () => {
        const wid = "rest-escape";

        await draw({ wid, t: "rect", c: 'red<img src="x" onerror="alert(1)">', "d[0]": "1" });

        const [event] = await loadWhiteboard(wid);
        expect(event.c).not.toContain("onerror");
    });

    test("Strips script from the Base64 textbox text before storing it", async () => {
        const wid = "rest-xss";
        const res = await draw({
            wid,
            t: "setTextboxText",
            "d[0]": "tb1",
            "d[1]": base64('<div>hi<img src="x" onerror="alert(1)"></div>'),
        });

        expect(res.status).toBe(200);
        const [event] = await loadWhiteboard(wid);
        expect(fromBase64(event.d[1])).toBe("<div>hi</div>");
    });

    test("Purifies the text when d is parsed as an object", async () => {
        const wid = "rest-xss-object";
        // "d[x]" turns "d" into an object; the client still reads d[1]
        const res = await draw({
            wid,
            t: "setTextboxText",
            "d[x]": "tb1",
            "d[1]": base64('<img src="x" onerror="alert(1)">'),
        });

        expect(res.status).toBe(200);
        const [event] = await loadWhiteboard(wid);
        expect(fromBase64(event.d[1])).toBe("");
    });

    test.each([
        ["without d", {}],
        ["without text", { "d[0]": "tb1" }],
        ["with a nested text value", { "d[0]": "tb1", "d[1][a]": "x" }],
    ])("Rejects setTextboxText %s and stores nothing", async (name, data) => {
        const wid = "rest-invalid-text";
        const res = await draw({ wid, t: "setTextboxText", ...data });

        expect(res.status).toBe(400);
        expect(await loadWhiteboard(wid)).toEqual([]);
    });

    test("Rejects a read-only whiteboard id once and draws nothing", async () => {
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId("rest-readonly");

        const res = await draw({ wid: readOnlyWid, t: "rect", "d[0]": "1" });

        expect(res.status).toBe(401);
        expect(await res.text()).toBe("");
        // the event would be stored under the read-only id itself
        expect(s_whiteboard.loadStoredData(readOnlyWid)).toEqual([]);
    });

    test("Rejects a missing whiteboard id", async () => {
        const res = await draw({ t: "rect" });

        expect(res.status).toBe(401);
    });
});

describe("POST /api/upload", () => {
    test("Answers 401 for a read-only whiteboard id", async () => {
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId("upload-readonly");

        const res = await upload({ wid: readOnlyWid, imagedata: PNG_BASE64 });

        expect(res.status).toBe(401);
    });

    test("Answers 500 without image data", async () => {
        const wid = "upload-no-data";

        try {
            // the upload creates the folder before it looks at the image data
            const res = await upload({ wid });

            expect(res.status).toBe(500);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test.each([
        ["a PNG data URL", "data:image/png;base64," + PNG_BASE64],
        ["a JPEG data URL", "data:image/jpeg;base64," + PNG_BASE64],
        ["plain Base64", PNG_BASE64],
    ])("Saves %s as a file named after the read-only id and the date", async (name, imagedata) => {
        const wid = "upload-image";
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);

        try {
            const res = await upload({ wid, date: "1234", imagedata });

            expect(res.status).toBe(200);
            expect(await res.text()).toBe("done");
            const file = path.join(uploadDir(wid), `${readOnlyWid}_1234.png`);
            expect(fs.readFileSync(file).toString("base64")).toBe(PNG_BASE64);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    describe("as a multipart form", () => {
        function uploadMultipart(fields, files = {}) {
            const form = new FormData();
            Object.entries(fields).forEach(([name, value]) => form.append(name, value));
            Object.entries(files).forEach(([name, content]) =>
                form.append(name, new Blob([content], { type: "text/plain" }), name + ".txt")
            );
            return fetch(`${baseUrl}/api/upload`, {
                method: "POST",
                body: form,
                signal: AbortSignal.timeout(2000),
            });
        }

        test("Saves the image of the field imagedata", async () => {
            const wid = "upload-multipart";
            const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);

            try {
                const res = await uploadMultipart({ wid, date: "7", imagedata: PNG_BASE64 });

                expect(res.status).toBe(200);
                const file = path.join(uploadDir(wid), `${readOnlyWid}_7.png`);
                expect(fs.readFileSync(file).toString("base64")).toBe(PNG_BASE64);
            } finally {
                fs.rmSync(uploadDir(wid), { recursive: true, force: true });
            }
        });

        // EN-3888: the form ended twice, the second answer stopped the server
        test("Answers once and keeps running when the form has file parts", async () => {
            const wid = "upload-multipart-file";
            const writeFile = jest.spyOn(require("fs-extra"), "writeFile");

            try {
                const res = await uploadMultipart(
                    { wid, date: "8", imagedata: PNG_BASE64 },
                    { first: "one", second: "two" }
                );
                expect(res.status).toBe(200);
                expect(await res.text()).toBe("done");

                // the server got time for a second answer, which would have stopped it
                await new Promise((resolve) => setTimeout(resolve, 100));
                expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200);
                expect(writeFile).toHaveBeenCalledTimes(1);
            } finally {
                writeFile.mockRestore();
                fs.rmSync(uploadDir(wid), { recursive: true, force: true });
            }
        });

        test("Does not store file parts in the temp folder", async () => {
            const wid = "upload-multipart-temp";
            // formidable writes an uploaded file with "new fs.WriteStream(path)"
            const writeStream = jest.spyOn(fs, "WriteStream", "get");

            try {
                await uploadMultipart({ wid, imagedata: PNG_BASE64 }, { first: "one" });

                expect(writeStream).not.toHaveBeenCalled();
            } finally {
                writeStream.mockRestore();
                fs.rmSync(uploadDir(wid), { recursive: true, force: true });
            }
        });

        test("Answers 400 for a body that is no form and stores nothing of it", async () => {
            const writeStream = jest.spyOn(fs, "WriteStream", "get");

            try {
                const res = await fetch(`${baseUrl}/api/upload`, {
                    method: "POST",
                    headers: { "Content-Type": "application/octet-stream" },
                    body: Buffer.alloc(5000, 1),
                    signal: AbortSignal.timeout(2000),
                });

                expect(res.status).toBe(400);
                expect(writeStream).not.toHaveBeenCalled();
            } finally {
                writeStream.mockRestore();
            }
        });

        test("Answers 400 for a form that cannot be parsed", async () => {
            const res = await fetch(`${baseUrl}/api/upload`, {
                method: "POST",
                headers: { "Content-Type": "multipart/form-data" },
                body: "no boundary",
                signal: AbortSignal.timeout(2000),
            });

            expect(res.status).toBe(400);
        });
    });

    test.each(["../x", "7.png/../../x", "1e3", "-1", " "])(
        "Answers 400 for the date %p, which is no time, and writes no file",
        async (date) => {
            const wid = "upload-date";
            const writeFile = jest.spyOn(require("fs-extra"), "writeFile");

            try {
                const res = await upload({ wid, date, imagedata: PNG_BASE64 });

                expect(res.status).toBe(400);
                expect(writeFile).not.toHaveBeenCalled();
            } finally {
                writeFile.mockRestore();
                fs.rmSync(uploadDir(wid), { recursive: true, force: true });
            }
        }
    );

    test.each([5, ["a"], { a: 1 }, true])(
        "Answers 400 for the image data %p of a JSON body, which is no text",
        async (imagedata) => {
            const wid = "upload-json";

            try {
                const res = await fetch(`${baseUrl}/api/upload`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ wid, imagedata }),
                    signal: AbortSignal.timeout(2000),
                });

                expect(res.status).toBe(400);
            } finally {
                fs.rmSync(uploadDir(wid), { recursive: true, force: true });
            }
        }
    );

    test("Saves the image of a JSON body with the date as a number", async () => {
        const wid = "upload-json-image";
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);

        try {
            const res = await fetch(`${baseUrl}/api/upload`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ wid, date: 7, imagedata: PNG_BASE64 }),
                signal: AbortSignal.timeout(2000),
            });

            expect(res.status).toBe(200);
            const file = path.join(uploadDir(wid), `${readOnlyWid}_7.png`);
            expect(fs.readFileSync(file).toString("base64")).toBe(PNG_BASE64);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Names the file after the current time without a date", async () => {
        const wid = "upload-no-date";
        const before = Date.now();

        try {
            await upload({ wid, imagedata: PNG_BASE64 });

            const [file] = fs.readdirSync(uploadDir(wid));
            const date = Number(/_(\d+)\.png$/.exec(file)[1]);
            expect(date).toBeGreaterThanOrEqual(before);
            expect(date).toBeLessThanOrEqual(Date.now());
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Serves the uploaded file under /uploads", async () => {
        const wid = "upload-served";
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId(wid);

        try {
            await upload({ wid, date: "1", imagedata: PNG_BASE64 });

            const res = await fetch(`${baseUrl}/uploads/${readOnlyWid}/${readOnlyWid}_1.png`);
            expect(res.status).toBe(200);
            expect(Buffer.from(await res.arrayBuffer()).toString("base64")).toBe(PNG_BASE64);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Answers 500 for a WebDAV upload while WebDAV is disabled", async () => {
        const wid = "upload-webdav-disabled";
        const webdavaccess = JSON.stringify({ webdavserver: "https://dav.example.org" });

        try {
            const res = await upload({ wid, imagedata: PNG_BASE64, webdavaccess });

            expect(res.status).toBe(500);
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Ignores WebDAV access data that is no JSON", async () => {
        const wid = "upload-webdav-invalid";

        try {
            const res = await upload({ wid, imagedata: PNG_BASE64, webdavaccess: "{broken" });

            expect(await res.text()).toBe("done");
        } finally {
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });

    test("Answers 500 when the upload folder cannot be created", async () => {
        const wid = "upload-folder-error";
        const ensureDir = jest
            .spyOn(require("fs-extra"), "ensureDir")
            .mockImplementation((dir, callback) => callback(new Error("read-only file system")));

        try {
            const res = await upload({ wid, imagedata: PNG_BASE64 });

            expect(res.status).toBe(500);
        } finally {
            ensureDir.mockRestore();
        }
    });

    test("Answers 500 when the file cannot be written", async () => {
        const wid = "upload-write-error";
        const writeFile = jest
            .spyOn(require("fs-extra"), "writeFile")
            .mockImplementation((file, data, encoding, callback) =>
                callback(new Error("disk full"))
            );

        try {
            const res = await upload({ wid, imagedata: PNG_BASE64 });

            expect(res.status).toBe(500);
        } finally {
            writeFile.mockRestore();
            fs.rmSync(uploadDir(wid), { recursive: true, force: true });
        }
    });
});

describe("websocket joinWhiteboard", () => {
    test("Answers with the frontend config and the ids of an editable whiteboard", async () => {
        const wid = "ws-join";

        const socket = await joinWhiteboard(wid);

        expect(socket.config).toEqual({
            common: require("./config/config").frontend,
            whiteboardSpecific: {
                correspondingReadOnlyWid: ReadOnlyBackendService.getReadOnlyId(wid),
                isReadOnly: false,
            },
        });
    });

    test("Marks a read-only whiteboard in the config", async () => {
        const readOnlyWid = ReadOnlyBackendService.getReadOnlyId("ws-join-readonly");

        const socket = await joinWhiteboard(readOnlyWid);

        expect(socket.config.whiteboardSpecific).toEqual({
            correspondingReadOnlyWid: readOnlyWid,
            isReadOnly: true,
        });
    });

    test("Registers the client with its screen resolution", async () => {
        const wid = "ws-join-info";

        const socket = await joinWhiteboard(wid);

        expect(WhiteboardInfoBackendService.join).toHaveBeenLastCalledWith(socket.id, wid, {
            w: 100,
            h: 100,
        });
    });

    test("Tells the clients already on the whiteboard about the new user", async () => {
        const wid = "ws-join-announce";
        const first = await joinWhiteboard(wid);

        const second = await joinWhiteboard(wid);
        await flush(first);

        expect(receivedEvents(first, "userJoined").length).toBeGreaterThanOrEqual(1);
        expect(receivedEvents(second, "userJoined")).toEqual([]);
    });
});

describe("websocket drawToWhiteboard", () => {
    test("Drops invalid textbox events and keeps handling later ones", async () => {
        const wid = "ws-invalid-text";
        const socket = await joinWhiteboard(wid);

        socket.emit("drawToWhiteboard", { wid, t: "setTextboxText" });
        socket.emit("drawToWhiteboard", { wid, t: "setTextboxText", d: null });
        socket.emit("drawToWhiteboard", null);
        socket.emit("drawToWhiteboard", "<b>no event</b>");
        socket.emit("drawToWhiteboard", { wid, t: "setTextboxText", d: ["tb1", base64("ok")] });
        await flush(socket);

        const events = await loadWhiteboard(wid);
        expect(events).toHaveLength(1);
        expect(fromBase64(events[0].d[1])).toBe("ok");
    });

    test("Stores the event and forwards it to the other clients, not to the sender", async () => {
        const wid = "ws-draw";
        const sender = await joinWhiteboard(wid);
        const editor = await joinWhiteboard(wid);
        const viewer = await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));
        const stranger = await joinWhiteboard("ws-draw-other");

        sender.emit("drawToWhiteboard", {
            wid,
            at: "token",
            t: "line",
            d: [1, 2, 3, 4],
            c: "blue",
        });
        await flush(sender);
        await flush(editor);
        await flush(viewer);
        await flush(stranger);

        // without the id of the editable whiteboard and the access token: the viewer must
        // learn neither of them
        const event = { t: "line", d: [1, 2, 3, 4], c: "blue" };
        expect(receivedEvents(editor, "drawToWhiteboard")).toEqual([[event]]);
        expect(receivedEvents(viewer, "drawToWhiteboard")).toEqual([[event]]);
        expect(receivedEvents(sender, "drawToWhiteboard")).toEqual([]);
        expect(receivedEvents(stranger, "drawToWhiteboard")).toEqual([]);
        expect(await loadWhiteboard(wid)).toEqual([
            { at: "token", t: "line", d: [1, 2, 3, 4], c: "blue" },
        ]);
    });

    test("Strips script from the textbox text before forwarding it", async () => {
        const wid = "ws-xss";
        const sender = await joinWhiteboard(wid);
        const editor = await joinWhiteboard(wid);

        sender.emit("drawToWhiteboard", {
            wid,
            t: "setTextboxText",
            d: ["tb1", base64("<div>hi</div><script>alert(1)</script>")],
        });
        await flush(sender);
        await flush(editor);

        const [[event]] = receivedEvents(editor, "drawToWhiteboard");
        expect(fromBase64(event.d[1])).toBe("<div>hi</div>");
        expect(console.warn).toHaveBeenCalledWith("setTextboxText payload needed be DOMpurified");
    });

    test("Ignores a client that has not joined a whiteboard", async () => {
        const wid = "ws-not-joined";
        const socket = io(baseUrl, { path: "/ws-api", transports: ["websocket"] });
        sockets.push(socket);
        socket.wid = "ws-not-joined-flush";

        socket.emit("drawToWhiteboard", { wid, t: "rect", d: [1, 2, 3, 4] });
        await flush(socket);

        expect(await loadWhiteboard(wid)).toEqual([]);
    });

    test("Ignores the drawing of a read-only viewer", async () => {
        const wid = "ws-readonly";
        const editor = await joinWhiteboard(wid);
        const viewer = await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));

        viewer.emit("drawToWhiteboard", { wid, t: "rect", d: [1, 2, 3, 4] });
        await flush(viewer);
        await flush(editor);

        expect(receivedEvents(editor, "drawToWhiteboard")).toEqual([]);
        expect(await loadWhiteboard(wid)).toEqual([]);
    });
});

describe("websocket updateScreenResolution", () => {
    test("Passes the new resolution of the client to the info service", async () => {
        const wid = "ws-resolution";
        const socket = await joinWhiteboard(wid);

        socket.emit("updateScreenResolution", { windowWidthHeight: { w: 640, h: 480 } });
        // look at the call before the round trip of flush() registers the client again
        const call = new Promise((resolve) =>
            WhiteboardInfoBackendService.setScreenResolution.mockImplementationOnce((...args) =>
                resolve(args)
            )
        );

        expect(await call).toEqual([socket.id, wid, { w: 640, h: 480 }]);
    });
});

describe("websocket toggleToolbar", () => {
    test.each([true, false])(
        "Forwards %s to the other clients of the whiteboard",
        async (value) => {
            const wid = "ws-toolbar-" + value;
            const agent = await joinWhiteboard(wid);
            const customer = await joinWhiteboard(wid);

            agent.emit("toggleToolbar", { value });
            await flush(agent);
            await flush(customer);

            expect(receivedEvents(customer, "toggleToolbar")).toEqual([[value]]);
            expect(receivedEvents(agent, "toggleToolbar")).toEqual([]);
        }
    );
});

describe("websocket disconnect", () => {
    test("Unregisters the client and lets the others remove its cursor", async () => {
        const wid = "ws-disconnect";
        const staying = await joinWhiteboard(wid);
        const leaving = await joinWhiteboard(wid);
        const leavingId = leaving.id;
        const badges = once(staying, "refreshUserBadges");

        leaving.close();
        await badges;

        expect(WhiteboardInfoBackendService.leave).toHaveBeenCalledWith(leavingId, wid);
    });
});

// EN-3889: whatever a client sends must neither stop the server nor reach another whiteboard
describe("untrusted whiteboard ids and events", () => {
    const health = () => fetch(`${baseUrl}/api/health`).then((res) => res.status);

    test.each(["../escape", "a/b", "board.json", "a b", ""])(
        "The REST API answers 400 for the whiteboard id %p",
        async (wid) => {
            const query = new URLSearchParams({ wid });

            expect((await fetch(`${baseUrl}/api/loadwhiteboard?${query}`)).status).toBe(400);
            expect((await fetch(`${baseUrl}/api/getReadOnlyWid?${query}`)).status).toBe(400);
            expect((await draw({ wid, t: "clear" })).status).toBe(400);
            expect((await upload({ wid, imagedata: PNG_BASE64 })).status).toBe(400);
        }
    );

    // every object has members of these names: they must be whiteboards like any other
    test.each(["constructor", "toString", "valueOf", "hasOwnProperty"])(
        "Handles the whiteboard id %p like any other id",
        async (wid) => {
            const socket = await joinWhiteboard(wid);

            expect(await loadWhiteboard(wid)).toEqual([]);
            socket.emit("drawToWhiteboard", { t: "rect", d: [1, 2, 3, 4], username: "anna" });
            await flush(socket);
            expect(await loadWhiteboard(wid)).toEqual([
                { t: "rect", d: [1, 2, 3, 4], username: "anna" },
            ]);

            socket.emit("drawToWhiteboard", { t: "undo", username: "anna" });
            await flush(socket);
            expect(await loadWhiteboard(wid)).toEqual([]);

            socket.emit("drawToWhiteboard", { t: "redo", username: "anna" });
            socket.emit("drawToWhiteboard", { t: "clear" });
            await flush(socket);
            expect(await loadWhiteboard(wid)).toEqual([]);
            expect((await draw({ wid, t: "rect" })).status).toBe(200);
        }
    );

    test("The REST API answers 400 without a whiteboard id or with a list of ids", async () => {
        expect((await fetch(`${baseUrl}/api/loadwhiteboard`)).status).toBe(400);
        expect((await fetch(`${baseUrl}/api/getReadOnlyWid?wid=a&wid=b`)).status).toBe(400);
        expect((await upload({ imagedata: PNG_BASE64 })).status).toBe(400);
    });

    test("Ignores events without content and keeps running", async () => {
        const socket = await joinWhiteboard("ws-empty-events");

        ["joinWhiteboard", "drawToWhiteboard", "updateScreenResolution", "toggleToolbar"].forEach(
            (event) => {
                socket.emit(event);
                socket.emit(event, null);
                socket.emit(event, "text");
                socket.emit(event, 42);
            }
        );
        await flush(socket);

        expect(await health()).toBe(200);
    });

    test("Does not let a client join a whiteboard with an invalid id", async () => {
        const socket = io(baseUrl, { path: "/ws-api", transports: ["websocket"] });
        sockets.push(socket);
        socket.received = [];
        socket.onAny((event, ...args) => socket.received.push([event, ...args]));

        socket.emit("joinWhiteboard", { wid: "../escape", windowWidthHeight: { w: 1, h: 1 } });
        socket.emit("joinWhiteboard", { wid: ["a"], windowWidthHeight: { w: 1, h: 1 } });
        socket.emit("joinWhiteboard", { windowWidthHeight: { w: 1, h: 1 } });
        socket.wid = "ws-invalid-join-valid";
        await flush(socket);

        // only the valid join of flush() was answered
        expect(receivedEvents(socket, "whiteboardConfig")).toHaveLength(1);
        const joined = WhiteboardInfoBackendService.join.mock.calls
            .filter(([clientId]) => clientId === socket.id)
            .map(([, wid]) => wid);
        expect(joined).toEqual(["ws-invalid-join-valid"]);
    });

    test("Stores a drawing in the joined whiteboard, whatever id the event names", async () => {
        const own = "ws-own-board";
        const other = "ws-other-board";
        const socket = await joinWhiteboard(own);

        socket.emit("drawToWhiteboard", { wid: other, t: "rect", d: [1, 2, 3, 4] });
        socket.emit("drawToWhiteboard", { t: "line", d: [1, 2, 3, 4] });
        await flush(socket);

        expect((await loadWhiteboard(own)).map((event) => event.t)).toEqual(["rect", "line"]);
        expect(await loadWhiteboard(other)).toEqual([]);
    });

    test("Clears only the joined whiteboard", async () => {
        const own = "ws-clear-own";
        const other = "ws-clear-other";
        await draw({ wid: other, t: "rect", username: "anna" });
        const socket = await joinWhiteboard(own);
        socket.emit("drawToWhiteboard", { wid: own, t: "rect", d: [1, 2, 3, 4] });

        socket.emit("drawToWhiteboard", { wid: other, t: "clear" });
        socket.emit("drawToWhiteboard", { wid: "../escape", t: "clear" });
        await flush(socket);

        expect(await loadWhiteboard(other)).toHaveLength(1);
        expect(await loadWhiteboard(own)).toEqual([]);
        expect(await health()).toBe(200);
    });

    test("Undoes only in the joined whiteboard", async () => {
        const own = "ws-undo-own";
        const other = "ws-undo-other";
        await draw({ wid: other, t: "rect", username: "anna", drawId: "1" });
        const socket = await joinWhiteboard(own);

        socket.emit("drawToWhiteboard", { wid: other, t: "undo", username: "anna" });
        await flush(socket);

        expect(await loadWhiteboard(other)).toHaveLength(1);
    });
});

// EN-3891: these events went to the clients of every whiteboard on the server
describe("events for the participants of one whiteboard", () => {
    test("Shows or hides the toolbar only on the whiteboard of the agent", async () => {
        const wid = "ws-toolbar-rooms";
        const agent = await joinWhiteboard(wid);
        const customer = await joinWhiteboard(wid);
        const viewer = await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));
        const stranger = await joinWhiteboard("ws-toolbar-other-board");
        const strangeViewer = await joinWhiteboard(
            ReadOnlyBackendService.getReadOnlyId("ws-toolbar-other-board")
        );

        agent.emit("toggleToolbar", { value: true });
        await flush(agent);
        await Promise.all([customer, viewer, stranger, strangeViewer].map(flush));

        expect(receivedEvents(customer, "toggleToolbar")).toEqual([[true]]);
        expect(receivedEvents(viewer, "toggleToolbar")).toEqual([[true]]);
        expect(receivedEvents(stranger, "toggleToolbar")).toEqual([]);
        expect(receivedEvents(strangeViewer, "toggleToolbar")).toEqual([]);
    });

    test("Ignores toggleToolbar of a client that has not joined a whiteboard", async () => {
        const wid = "ws-toolbar-not-joined";
        const customer = await joinWhiteboard(wid);
        const outsider = io(baseUrl, { path: "/ws-api", transports: ["websocket"] });
        sockets.push(outsider);
        outsider.wid = "ws-toolbar-outsider";

        outsider.emit("toggleToolbar", { value: true });
        await flush(outsider);
        await flush(customer);

        expect(receivedEvents(customer, "toggleToolbar")).toEqual([]);
    });

    test("Ignores toggleToolbar of a read-only viewer", async () => {
        const wid = "ws-toolbar-viewer";
        const customer = await joinWhiteboard(wid);
        const viewer = await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));

        viewer.emit("toggleToolbar", { value: true });
        await flush(viewer);
        await flush(customer);

        expect(receivedEvents(customer, "toggleToolbar")).toEqual([]);
    });

    test("Announces a new user only on its whiteboard and the read-only twin", async () => {
        const wid = "ws-joined-rooms";
        const agent = await joinWhiteboard(wid);
        const viewer = await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));
        const stranger = await joinWhiteboard("ws-joined-other-board");
        [agent, viewer, stranger].forEach((socket) => (socket.received.length = 0));

        await joinWhiteboard(wid);
        // flush() joins again, which the others on the same whiteboard get to hear as well
        await Promise.all([agent, viewer, stranger].map(flush));

        expect(receivedEvents(agent, "userJoined").length).toBeGreaterThanOrEqual(1);
        expect(receivedEvents(viewer, "userJoined").length).toBeGreaterThanOrEqual(1);
        expect(receivedEvents(stranger, "userJoined")).toEqual([]);
    });

    test("Announces a read-only viewer to the editors of the whiteboard", async () => {
        const wid = "ws-joined-viewer";
        const agent = await joinWhiteboard(wid);

        await joinWhiteboard(ReadOnlyBackendService.getReadOnlyId(wid));
        await flush(agent);

        expect(receivedEvents(agent, "userJoined").length).toBeGreaterThanOrEqual(1);
    });
});
