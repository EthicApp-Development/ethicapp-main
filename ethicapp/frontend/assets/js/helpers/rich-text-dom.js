// Builds the DOM of a YouTube video as the case views show it (#785, #788):
// a click-to-load facade built from the video id only, which requests nothing
// from YouTube or Google until it is activated. Text only ever goes into text
// nodes, and attributes are set only to values EthicApp builds or validates,
// as canonical-schemas/rich-text/README.md requires.
//
// Until #1585 it also built the rich text of the AngularJS designs and
// dashboard pages from a parsed tree (#765); those pages are React now, and
// draw rich text with frontend-shared/rich-text/.

import {
    canonicalYoutubeUrl, isYoutubeVideoId, youtubeEmbedUrl,
} from "../../../../common/modules/youtube-urls.js";

/** The class of the button that replaces itself with the player when activated. */
export const VIDEO_FACADE_CLASS = "rich-text-video-facade";
/** The class of the element holding a video's title, inside its facade. */
export const VIDEO_TITLE_CLASS = "rich-text-video-title";

const PLAYER_ALLOW = "accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture;"
    + " fullscreen";

// English fallbacks; the views pass translated labels.
const DEFAULT_LABELS = {
    playVideo:        "Play video",
    videoUnavailable: "Video not available",
    opensInNewTab:    "(opens in a new tab)",
};

function element(document, tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
        node.setAttribute("class", className);
    }
    if (text) {
        node.appendChild(document.createTextNode(text));
    }
    return node;
}

/** A duration in seconds as m:ss or h:mm:ss, or null when it is not known. */
export function formatVideoDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
        return null;
    }
    const total = Math.round(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const rest = String(total % 60).padStart(2, "0");
    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
        : `${minutes}:${rest}`;
}

function buildLinkElement(document, href) {
    const link = document.createElement("a");
    link.setAttribute("href", href);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    return link;
}

function appendNewTabNotice(document, link, labels) {
    link.appendChild(document.createTextNode(" "));
    link.appendChild(element(document, "span", "sr-only", labels.opensInNewTab));
    return link;
}

function buildVideoFacade(document, { videoId, title, metadata }, labels) {
    const button = element(document, "button", VIDEO_FACADE_CLASS);
    button.setAttribute("type", "button");
    button.setAttribute("data-video-id", videoId);
    button.setAttribute("aria-label", `${labels.playVideo}: ${title}`);

    const placeholder = element(document, "span", "rich-text-video-placeholder");
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.appendChild(element(document, "span", "rich-text-video-play"));
    button.appendChild(placeholder);

    const caption = element(document, "span", "rich-text-video-caption");
    caption.appendChild(element(document, "span", VIDEO_TITLE_CLASS, title));
    const details = element(document, "span", "rich-text-video-details");
    const duration = formatVideoDuration(metadata?.durationSeconds);
    if (duration) {
        details.appendChild(element(document, "span", "rich-text-video-duration", duration));
    }
    details.appendChild(element(document, "span", "rich-text-video-source", "YouTube"));
    caption.appendChild(details);
    button.appendChild(caption);
    return button;
}

// A video the case reports as removed, private or not embeddable: a notice and
// the link to watch it on YouTube, instead of a play button.
function buildUnavailableVideo(document, { videoId, title }, labels) {
    const card = element(document, "div", "rich-text-video-unavailable");
    card.appendChild(element(document, "span", VIDEO_TITLE_CLASS, title));
    card.appendChild(element(document, "span", "rich-text-video-notice",
        labels.videoUnavailable));
    const url = canonicalYoutubeUrl(videoId);
    const link = buildLinkElement(document, url);
    link.appendChild(document.createTextNode(url));
    card.appendChild(appendNewTabNotice(document, link, labels));
    card.appendChild(element(document, "span", "rich-text-video-source", "YouTube"));
    return card;
}

/**
 * A YouTube video as the teacher views show it (#785, #788): the click-to-load
 * facade, or a notice with the watch link when `metadata` reports the video
 * removed, private or not embeddable.
 * - `video`: `{ videoId, title, metadata }`; `videoId` must be a valid YouTube
 *   id, and `metadata` may be null.
 * - `labels`: translated `playVideo`, `videoUnavailable` and `opensInNewTab`;
 *   English texts stand in for missing ones.
 */
export function buildVideoBlock(document, video, labels) {
    if (!isYoutubeVideoId(video?.videoId)) {
        throw new TypeError("Invalid YouTube video id.");
    }
    const allLabels = { ...DEFAULT_LABELS, ...labels };
    const availability = video.metadata?.availability;
    if (typeof availability === "string" && availability !== "available") {
        return buildUnavailableVideo(document, video, allLabels);
    }
    const box = element(document, "div", "rich-text-video");
    box.appendChild(buildVideoFacade(document, video, allLabels));
    return box;
}

/**
 * The player that replaces a video's facade: a privacy-enhanced YouTube embed
 * built from the validated id only, playing as soon as it loads.
 */
export function buildVideoPlayer(document, videoId, title) {
    const player = element(document, "iframe", "rich-text-video-player");
    player.setAttribute("src", `${youtubeEmbedUrl(videoId)}&autoplay=1`);
    player.setAttribute("title", title || "YouTube");
    player.setAttribute("allow", PLAYER_ALLOW);
    player.setAttribute("allowfullscreen", "");
    player.setAttribute("loading", "lazy");
    player.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    return player;
}

/**
 * Plays the video whose facade holds `target`, when that facade is inside
 * `host`: replaces the facade with the player and focuses it. Returns the
 * player, or null when `target` is not inside a facade of `host`.
 */
export function activateVideoFacade(host, target) {
    const facade = target?.closest?.(`.${VIDEO_FACADE_CLASS}`);
    const videoId = facade?.getAttribute("data-video-id");
    if (!facade || !host.contains(facade) || !isYoutubeVideoId(videoId)) {
        return null;
    }
    const title = facade.querySelector(`.${VIDEO_TITLE_CLASS}`)?.textContent;
    const player = buildVideoPlayer(host.ownerDocument, videoId, title);
    facade.replaceWith(player);
    player.focus();
    return player;
}
