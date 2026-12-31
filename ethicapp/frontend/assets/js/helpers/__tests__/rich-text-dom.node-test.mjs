// The video facade of the case views (#785, #788). The rich text trees these
// helpers drew for the AngularJS designs and dashboard pages (#765) went with
// those pages (#1585); React draws rich text with frontend-shared/rich-text/.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    activateVideoFacade, buildVideoBlock, buildVideoPlayer, formatVideoDuration,
} from "../rich-text-dom.js";

const VIDEO_ID = "M7lc1UVf-VE";

// Just enough of a DOM to see what the builder creates.
const fakeDocument = {
    createElement:  tag => ({ tag, attributes: {}, children: [], ...elementMethods }),
    createTextNode: value => ({ text: value }),
};
const elementMethods = {
    setAttribute(name, value) {
        this.attributes[name] = value;
    },
    appendChild(child) {
        this.children.push(child);
        return child;
    },
};

function escape(text) {
    return text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

function serialize(node) {
    if ("text" in node) {
        return escape(node.text);
    }
    const inner = node.children.map(serialize).join("");
    const attributes = Object.entries(node.attributes).map(([name, value]) => ` ${name}="${value}"`)
        .join("");
    return `<${node.tag}${attributes}>${inner}</${node.tag}>`;
}

function textOf(node) {
    return "text" in node ? node.text : node.children.map(textOf).join("");
}

const SR_NEW_TAB = "<span class=\"sr-only\">(opens in a new tab)</span>";

describe("the video block of the case views (#785, #788)", () => {
    const metadata = {
        title:           "Título en YouTube",
        description:     "",
        channelTitle:    "Canal",
        durationSeconds: 933,
        availability:    "available",
    };

    function facadeOf(block) {
        assert.equal(block.tag, "div");
        assert.equal(block.attributes.class, "rich-text-video");
        const [button] = block.children;
        assert.equal(button.tag, "button");
        return button;
    }

    it("builds a button from the id only, requesting nothing before activation", () => {
        const block = buildVideoBlock(fakeDocument,
            { videoId: VIDEO_ID, title: "El <video>", metadata: null },
            { playVideo: "Reproducir video" });
        assert.deepEqual(facadeOf(block).attributes, {
            "class":         "rich-text-video-facade",
            "type":          "button",
            "data-video-id": VIDEO_ID,
            "aria-label":    "Reproducir video: El <video>",
        });
        const html = serialize(block);
        assert.doesNotMatch(html, /https?:|youtube\.com|youtu\.be|ytimg|google|<img|<iframe/u);
        assert.equal(html,
            "<div class=\"rich-text-video\"><button class=\"rich-text-video-facade\""
            + ` type="button" data-video-id="${VIDEO_ID}"`
            + " aria-label=\"Reproducir video: El <video>\">"
            + "<span class=\"rich-text-video-placeholder\" aria-hidden=\"true\">"
            + "<span class=\"rich-text-video-play\"></span></span>"
            + "<span class=\"rich-text-video-caption\">"
            + "<span class=\"rich-text-video-title\">El &lt;video&gt;</span>"
            + "<span class=\"rich-text-video-details\">"
            + "<span class=\"rich-text-video-source\">YouTube</span></span></span>"
            + "</button></div>");
    });

    it("shows the duration from the case's metadata, and the title it is given", () => {
        const block = buildVideoBlock(fakeDocument,
            { videoId: VIDEO_ID, title: "El <video>", metadata });
        assert.equal(textOf(facadeOf(block)), "El <video>15:33YouTube");
        assert.doesNotMatch(serialize(block), /https?:|youtube\.com|ytimg|google|<img|<iframe/u);
    });

    it("shows no duration when the metadata is missing or has none", () => {
        for (const videoMetadata of [null, undefined, {}, { durationSeconds: 0 }]) {
            const block = buildVideoBlock(fakeDocument,
                { videoId: VIDEO_ID, title: "Caso", metadata: videoMetadata });
            assert.equal(block.attributes.class, "rich-text-video");
            assert.doesNotMatch(serialize(block), /rich-text-video-duration/u,
                JSON.stringify(videoMetadata));
        }
    });

    it("shows a notice and the watch link for unavailable videos", () => {
        for (const availability of ["removed", "private", "not_embeddable"]) {
            const html = serialize(buildVideoBlock(fakeDocument,
                { videoId: VIDEO_ID, title: "El <video>", metadata: { availability } },
                { videoUnavailable: "Video no disponible" }));
            assert.equal(html, "<div class=\"rich-text-video-unavailable\">"
                + "<span class=\"rich-text-video-title\">El &lt;video&gt;</span>"
                + "<span class=\"rich-text-video-notice\">Video no disponible</span>"
                + `<a href="https://www.youtube.com/watch?v=${VIDEO_ID}" target="_blank"`
                + ` rel="noopener noreferrer">https://www.youtube.com/watch?v=${VIDEO_ID}`
                + ` ${SR_NEW_TAB}</a>`
                + "<span class=\"rich-text-video-source\">YouTube</span></div>", availability);
            assert.doesNotMatch(html, /<button/u);
        }
    });

    it("builds the notice of an unavailable video, with English fallback labels", () => {
        const block = buildVideoBlock(fakeDocument,
            { videoId: VIDEO_ID, title: "Caso", metadata: { availability: "private" } });
        assert.equal(block.attributes.class, "rich-text-video-unavailable");
        assert.match(serialize(block), /Video not available.*\(opens in a new tab\)/u);
    });

    it("refuses anything but a video id", () => {
        for (const videoId of ["\"><script>", "https://youtu.be/x", undefined]) {
            assert.throws(() => buildVideoBlock(fakeDocument, { videoId, title: "x" }),
                TypeError, String(videoId));
        }
        assert.throws(() => buildVideoBlock(fakeDocument, null), TypeError);
    });
});

describe("activating a video facade (#785, #788)", () => {
    function fakeFacade(videoId) {
        const facade = {
            replacedWith:  null,
            getAttribute:  name => (name === "data-video-id" ? videoId : null),
            querySelector: () => ({ textContent: "El <video>" }),
            replaceWith(node) {
                this.replacedWith = node;
            },
        };
        return facade;
    }

    function fakeHost(facades) {
        const ownerDocument = {
            ...fakeDocument,
            createElement: tag => ({
                ...fakeDocument.createElement(tag),
                focused: false,
                focus() {
                    this.focused = true;
                },
            }),
        };
        return { ownerDocument, contains: node => facades.includes(node) };
    }

    function targetIn(facade) {
        return { closest: selector => (selector === ".rich-text-video-facade" ? facade : null) };
    }

    it("replaces the facade with the focused player", () => {
        const facade = fakeFacade(VIDEO_ID);
        const player = activateVideoFacade(fakeHost([facade]), targetIn(facade));
        assert.equal(facade.replacedWith, player);
        assert.equal(player.tag, "iframe");
        assert.equal(player.attributes.title, "El <video>");
        assert.match(player.attributes.src, /^https:\/\/www\.youtube-nocookie\.com\/embed\//u);
        assert.equal(player.focused, true);
    });

    it("ignores clicks outside a facade of the host, or on a facade without a valid id", () => {
        const outside = fakeFacade(VIDEO_ID);
        const invalid = fakeFacade("\"><script>");
        const host = fakeHost([invalid]);
        for (const target of [targetIn(null), targetIn(outside), targetIn(invalid), {}, null]) {
            assert.equal(activateVideoFacade(host, target), null);
        }
        assert.equal(outside.replacedWith, null);
        assert.equal(invalid.replacedWith, null);
    });
});

describe("video durations (#785)", () => {
    it("formats m:ss and h:mm:ss", () => {
        assert.equal(formatVideoDuration(5), "0:05");
        assert.equal(formatVideoDuration(65), "1:05");
        assert.equal(formatVideoDuration(933), "15:33");
        assert.equal(formatVideoDuration(59.6), "1:00");
        assert.equal(formatVideoDuration(3600), "1:00:00");
        assert.equal(formatVideoDuration(3725), "1:02:05");
        assert.equal(formatVideoDuration(36000 + 59), "10:00:59");
    });

    it("has no duration for unknown or live videos", () => {
        for (const value of [null, undefined, 0, -3, Number.NaN, Infinity, "60"]) {
            assert.equal(formatVideoDuration(value), null, String(value));
        }
    });
});

describe("the video player (#785)", () => {
    it("embeds the privacy-enhanced player built from the id, autoplaying", () => {
        const player = buildVideoPlayer(fakeDocument, VIDEO_ID, "El <video>");
        const src = `https://www.youtube-nocookie.com/embed/${VIDEO_ID}`
            + "?playsinline=1&rel=0&autoplay=1";
        const allow = "accelerometer; autoplay; encrypted-media; gyroscope;"
            + " picture-in-picture; fullscreen";
        assert.equal(player.tag, "iframe");
        assert.deepEqual(player.attributes, {
            "class":           "rich-text-video-player",
            "src":             src,
            "title":           "El <video>",
            "allow":           allow,
            "allowfullscreen": "",
            "loading":         "lazy",
            "referrerpolicy":  "strict-origin-when-cross-origin",
        });
        assert.deepEqual(player.children, []);
    });

    it("refuses anything but a video id", () => {
        assert.throws(() => buildVideoPlayer(fakeDocument, "https://youtu.be/x", "x"), TypeError);
        assert.equal(buildVideoPlayer(fakeDocument, VIDEO_ID, "").attributes.title, "YouTube");
    });
});
