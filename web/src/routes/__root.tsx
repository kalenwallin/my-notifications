import prism from "../prism.svg?no-inline";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import "../style.css";
export const Route = createRootRoute({
  head: () => ({
    links: [{ rel: "icon", type: "image/svg+xml", href: prism }],
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "MyNotifications" },
    ],
  }),
  component: () => (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try {document.documentElement.dataset.theme=localStorage.getItem("appearance") || "system"} catch {}`,
          }}
        />
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
