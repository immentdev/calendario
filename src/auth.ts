import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { isAllowedEmail } from "@/lib/domain";
import { upsertUserFromGoogle } from "@/lib/users";

export const { handlers, auth, signIn, signOut } = NextAuth({
  // Dietro Netlify l'host arriva da proxy; il redirect URI è comunque vincolato in Google Cloud.
  trustHost: true,
  providers: [
    Google({
      // `hd` suggerisce a Google di mostrare solo account del dominio; il vero controllo è in signIn().
      authorization: { params: { hd: process.env.ALLOWED_DOMAIN ?? "imment.it", prompt: "select_account" } },
    }),
  ],
  session: { strategy: "jwt" },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    async signIn({ profile }) {
      return profile?.email_verified === true && isAllowedEmail(profile.email);
    },
    async jwt({ token, profile }) {
      // Solo al login `profile` è presente: agganciamo l'id utente interno al token.
      if (profile?.email) {
        const user = await upsertUserFromGoogle({
          email: profile.email,
          name: profile.name,
          image: profile.picture as string | undefined,
        });
        token.uid = user.id;
        token.role = user.role;
        token.slug = user.slug;
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.uid as string;
      session.user.role = token.role as "admin" | "member";
      session.user.slug = token.slug as string;
      return session;
    },
  },
});
