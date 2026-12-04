import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { clerkClient } from "@clerk/express";
import prisma from "../lib/prisma.js";

// City Church's Connect dashboard signs its staff into ChurchPost without a second login.
// Connect has already verified the person's church email; this only trusts calls that carry the shared secret,
// and only for people who are already members of the one org named in CONNECT_SSO_ORG_SLUG.
const router = Router();

const PATHS = new Set(["/", "/compose", "/calendar", "/posts", "/analytics", "/graphics"]);

function secretMatches(header) {
  const secret = process.env.CONNECT_SSO_SECRET;
  if (!secret || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

router.post("/connect", async (req, res, next) => {
  try {
    if (!secretMatches(req.headers.authorization)) return res.status(401).json({ error: "unauthorized" });
    const slug = process.env.CONNECT_SSO_ORG_SLUG;
    const email = String(req.body?.email || "").trim().toLowerCase();
    const path = PATHS.has(req.body?.path) ? req.body.path : "/";
    if (!slug || !email) return res.status(400).json({ error: "bad_request" });

    const org = await prisma.organization.findUnique({ where: { slug } });
    if (!org) return res.status(404).json({ error: "org_not_found" });

    const { data: users } = await clerkClient.users.getUserList({ emailAddress: [email], limit: 5 });
    const clerkIds = users.map((u) => u.id);
    const member = clerkIds.length
      ? await prisma.orgUser.findFirst({ where: { organizationId: org.id, clerkId: { in: clerkIds } } })
      : null;
    if (!member) return res.status(404).json({ error: "not_member" });

    const token = await clerkClient.signInTokens.createSignInToken({ userId: member.clerkId, expiresInSeconds: 120 });
    const base = (process.env.CLIENT_URL || "https://app.churchpost.social").replace(/\/$/, "");
    const url = `${base}/sso?ticket=${encodeURIComponent(token.token)}&org=${encodeURIComponent(org.id)}&to=${encodeURIComponent(path)}`;
    res.json({ url });
  } catch (err) {
    next(err);
  }
});

export default router;
