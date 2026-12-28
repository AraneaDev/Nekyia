/* global document, fetch, Node */
// The left end of the bar, in place of VitePress' own title: the mark leads to
// the start page, and the name opens the menu with all Aranea tools.
import { h, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useData, useRoute, withBase } from "vitepress";
import VPImage from "vitepress/dist/client/theme-default/components/VPImage.vue";
import { useSidebar } from "vitepress/dist/client/theme-default/composables/sidebar.js";
import site from "./site.json";

const FEED = "https://raw.githubusercontent.com/AraneaDev/aranea-marketplace/main/generated/site-feed.json";
// The page carries the tools of its last sync, so the menu works without the feed.
const groups = ref(site.menu);
let asked = false;

const isTool = (tool) =>
    typeof tool?.name === "string" &&
    typeof tool.promise === "string" &&
    /^https:\/\//.test(tool.href) &&
    /^data:image\/svg\+xml,/.test(tool.mark);

/** Takes the tools of today. Anything unexpected leaves the ones of the last sync. */
async function refreshMenu() {
    if (asked) return;
    asked = true;
    try {
        const response = await fetch(FEED);
        if (!response.ok) return;
        const { menu } = await response.json();
        if (
            menu.length > 0 &&
            menu.every(({ title, tools }) => typeof title === "string" && tools.length > 0 && tools.every(isTool))
        )
            groups.value = menu;
    } catch {
        // Offline, or GitHub does not answer.
    }
}

const toolLink = ({ name, promise, href, mark }) =>
    h("li", { key: href }, [
        h("a", { href, "aria-current": href === site.docs ? "true" : undefined }, [
            h("img", { src: mark, alt: "", width: 32, height: 32 }),
            h("span", [h("b", name), h("small", promise)]),
        ]),
    ]);

const panel = () =>
    h("div", { class: "tools-panel" }, [
        h("div", { class: "tools-groups" }, groups.value.map(({ title, tools }) =>
            h("section", { key: title }, [h("p", { class: "tools-moment" }, title), h("ul", tools.map(toolLink))]))),
        h("a", { class: "tools-all", href: "https://aranea.dev/tools" }, "All tools on aranea.dev"),
    ]);

export default {
    setup() {
        const { theme } = useData();
        const { hasSidebar } = useSidebar();
        const route = useRoute();
        const menu = ref();
        const close = () => menu.value?.removeAttribute("open");
        const outside = ({ target }) => {
            if (target instanceof Node && !menu.value?.contains(target)) close();
        };
        const escape = ({ key }) => {
            if (key !== "Escape" || !menu.value?.open) return;
            close();
            menu.value.querySelector("summary").focus();
        };
        onMounted(() => {
            refreshMenu();
            document.addEventListener("pointerdown", outside);
            document.addEventListener("focusin", outside);
            document.addEventListener("keydown", escape);
        });
        onBeforeUnmount(() => {
            document.removeEventListener("pointerdown", outside);
            document.removeEventListener("focusin", outside);
            document.removeEventListener("keydown", escape);
        });
        watch(() => route.path, close);
        return () =>
            h("div", { class: ["VPNavBarTitle", { "has-sidebar": hasSidebar.value }] }, [
                h("a", { class: "home-mark", href: withBase("/"), "aria-label": `${site.name}, start page` }, [
                    h(VPImage, { class: "logo", image: theme.value.logo }),
                ]),
                // A details element opens without JavaScript too.
                h("details", { ref: menu, class: "tools-menu" }, [
                    h("summary", { title: "All Aranea tools" }, [
                        h("span", { class: "tools-family" }, ["Aranea ", h("i", "/")]),
                        h("span", site.name.replace(/^Aranea /, "")),
                    ]),
                    panel(),
                ]),
            ]);
    },
};
