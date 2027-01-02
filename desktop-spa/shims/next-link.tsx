import React from "react";
import { Link as RouterLink, type LinkProps as RouterLinkProps } from "react-router-dom";

type HrefObject = {
  pathname?: string;
  search?: string;
  hash?: string;
};

type NextLinkProps = Omit<RouterLinkProps, "to"> & {
  href: string | HrefObject;
  prefetch?: boolean;
  scroll?: boolean;
  shallow?: boolean;
  legacyBehavior?: boolean;
};

function resolveHref(href: string | HrefObject): string {
  if (typeof href === "string") return href;
  return `${href.pathname || ""}${href.search || ""}${href.hash || ""}`;
}

export const Link = React.forwardRef<HTMLAnchorElement, NextLinkProps>(function Link(
  { href, prefetch: _p, scroll: _s, shallow: _sh, legacyBehavior: _lb, ...rest },
  ref,
) {
  const to = resolveHref(href);
  if (/^https?:\/\//i.test(to)) {
    return <a ref={ref} href={to} {...(rest as React.AnchorHTMLAttributes<HTMLAnchorElement>)} />;
  }
  return <RouterLink ref={ref} to={to} {...rest} />;
});

export default Link;
