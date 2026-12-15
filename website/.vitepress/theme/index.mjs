/* global document, Element, HTMLImageElement, MutationObserver, setTimeout */
import DefaultTheme from "vitepress/theme-without-fonts";
const THEME_COLOR = { dark: "#08090b", light: "#fbfcfd" };
import "./style.css";

// A native modal keeps keyboard focus and the backdrop in sync.
let current;
function closeViewer() {
    current?.close();
}

function openViewer(src, alt, opener) {
    closeViewer();
    const dialog = document.createElement("dialog");
    current = dialog;
    dialog.className = "shot-viewer";
    dialog.setAttribute("aria-label", alt || "Screenshot");
    const close = document.createElement("button");
    close.textContent = "Close ×";
    close.className = "shot-close";
    close.onclick = closeViewer;
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = "Loading image…";
    const zoom = document.createElement("button");
    zoom.className = "shot-zoom";
    zoom.hidden = true;
    zoom.setAttribute("aria-label", "Show original size");
    zoom.setAttribute("aria-pressed", "false");
    const image = document.createElement("img");
    image.alt = alt;
    image.onload = () => {
        status.remove();
        zoom.hidden = false;
    };
    image.onerror = () => {
        const link = document.createElement("a");
        link.href = src;
        link.textContent = "Open original";
        status.textContent = "The image could not load. ";
        status.append(link);
    };
    zoom.onclick = (event) => {
        // Record the point before the image changes size. Keyboard zoom uses the centre.
        const rect = image.getBoundingClientRect();
        const x = event.detail ? (event.clientX - rect.left) / rect.width : 0.5;
        const y = event.detail ? (event.clientY - rect.top) / rect.height : 0.5;
        const full = zoom.getAttribute("aria-pressed") !== "true";
        zoom.setAttribute("aria-pressed", String(full));
        if (!full) return dialog.scrollTo(0, 0);
        const enlarged = image.getBoundingClientRect();
        dialog.scrollBy(
            enlarged.left + x * enlarged.width - dialog.clientWidth / 2,
            enlarged.top + y * enlarged.height - dialog.clientHeight / 2,
        );
    };
    zoom.append(image);
    dialog.append(close, status, zoom);
    dialog.onclick = (event) => {
        if (event.target === dialog) closeViewer();
    };
    dialog.onclose = () => {
        dialog.remove();
        if (current === dialog) {
            current = undefined;
            opener.focus({ preventScroll: true });
        }
    };
    document.body.append(dialog);
    dialog.showModal();
    image.src = src;
}

function focusable() {
    for (const image of document.querySelectorAll(".vp-doc img")) {
        if (!image.closest("a,button")) {
            image.tabIndex = 0;
            image.setAttribute("role", "button");
            image.setAttribute("aria-haspopup", "dialog");
            image.setAttribute(
                "aria-label",
                "Enlarge " + (image.alt || "screenshot"),
            );
        }
    }
}

function listen() {
    document.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const link = event.target.closest("a[data-viewer]");
        if (link) {
            event.preventDefault();
            openViewer(link.href, link.dataset.viewer, link);
        } else if (event.target.matches('.vp-doc img[role="button"]')) {
            const img = event.target;
            openViewer(
                img.dataset.full || img.currentSrc || img.src,
                img.alt,
                img,
            );
        }
    });
    document.addEventListener("keydown", (event) => {
        if (current && event.key === "x") closeViewer();
        if (
            (event.key === "Enter" || event.key === " ") &&
            event.target instanceof HTMLImageElement &&
            event.target.matches('.vp-doc img[role="button"]')
        ) {
            event.preventDefault();
            event.target.click();
        }
    });
}

/** Keep theme-color on the page's background as the appearance switches. */
function followAppearance() {
    const root = document.documentElement;
    const sync = () => {
        const meta = document.querySelector('meta[name="theme-color"]');
        meta?.setAttribute(
            "content",
            root.classList.contains("dark")
                ? THEME_COLOR.dark
                : THEME_COLOR.light,
        );
    };
    new MutationObserver(sync).observe(root, {
        attributes: true,
        attributeFilter: ["class"],
    });
    sync();
}

export default {
    extends: DefaultTheme,
    enhanceApp({ router }) {
        if (typeof document === "undefined") {
            return;
        }
        listen();
        followAppearance();
        const previous = router.onAfterRouteChange;
        router.onAfterRouteChange = async (to) => {
            await previous?.(to);
            closeViewer();
            setTimeout(focusable, 100);
        };
        setTimeout(focusable, 100);
    },
};
