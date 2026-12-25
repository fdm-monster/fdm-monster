import { z } from "zod";
import { AppConstants } from "@/server.constants";
import { ROLES } from "@/constants/authorization.constants";

const roleNameSchema = z.enum([ROLES.ADMIN, ROLES.OPERATOR, ROLES.GUEST]);

export const registerUserSchema = z.object({
  username: z.string().min(AppConstants.DEFAULT_USERNAME_MINLEN).nonempty(),
  password: z.string().min(AppConstants.DEFAULT_PASSWORD_MINLEN).nonempty(),
});

export const changePasswordSchema = z.object({
  oldPassword: z.string().nonempty(),
  newPassword: z.string().min(AppConstants.DEFAULT_PASSWORD_MINLEN).nonempty(),
});

export const registerUserWithRolesSchema = z.object({
  username: z.string().min(AppConstants.DEFAULT_USERNAME_MINLEN).nonempty(),
  password: z.string().min(AppConstants.DEFAULT_PASSWORD_MINLEN).nonempty(),
  roles: z.array(roleNameSchema),
});

export const setUserRolesSchema = z.object({
  roles: z.array(roleNameSchema),
});

// Language tag of the UI translation ("es", "en", "pt-BR"); null resets to the browser language.
// The server does not keep a list of languages: adding one only requires a client translation file.
export const userLanguageSchema = z.object({
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, "language must be a language tag like 'es' or 'pt-BR'")
    .nullable(),
});

export const usernameSchema = z.object({
  username: z.string().min(AppConstants.DEFAULT_USERNAME_MINLEN).nonempty(),
});

export const isVerifiedSchema = z.object({
  isVerified: z.boolean(),
});

export const isRootUserSchema = z.object({
  isRootUser: z.boolean(),
});
