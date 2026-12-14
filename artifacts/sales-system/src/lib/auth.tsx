import React, { createContext, useContext, useEffect, useState } from "react";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { useLocation } from "wouter";

// Register the token getter immediately when the module loads
// so that initial API requests during the first render have the token.
setAuthTokenGetter(() => localStorage.getItem("token"));

export interface AuthUser {
  userId: number;
  username: string;
  role: string;
  permissions: string[];
  maxDiscountPct?: number;
  mustChangePassword?: boolean;
}

interface AuthContextType {
  isAuthenticated: boolean;
  token: string | null;
  user: AuthUser | null;
  login: (token: string) => void;
  logout: () => void;
}

function decodeJwt(token: string): AuthUser | null {
  try {
    const payload = token.split(".")[1];
    return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

const AuthContext = createContext<AuthContextType>({
  isAuthenticated: false,
  token: null,
  user: null,
  login: () => {},
  logout: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem("token"),
  );
  const [user, setUser] = useState<AuthUser | null>(() => {
    const t = localStorage.getItem("token");
    return t ? decodeJwt(t) : null;
  });
  const [, setLocation] = useLocation();

  const login = (newToken: string) => {
    localStorage.setItem("token", newToken);
    setToken(newToken);
    setUser(decodeJwt(newToken));
  };

  const logout = () => {
    localStorage.removeItem("token");
    setToken(null);
    setUser(null);
    setLocation("/login");
  };

  return (
    <AuthContext.Provider
      value={{ isAuthenticated: !!token, token, user, login, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export function useIsAdmin(): boolean {
  const { user } = useContext(AuthContext);
  return user?.role === "admin";
}

export function useHasPermission(permission?: string | string[]): boolean {
  const { user } = useContext(AuthContext);
  if (!user) return false;
  if (user.role === "admin") return true;
  if (!permission) return true;
  const userPerms = Array.isArray(user.permissions)
    ? user.permissions
    : (typeof user.permissions === "string" ? JSON.parse(user.permissions || "[]") : []);
  if (Array.isArray(permission)) {
    return permission.some((p) => userPerms.includes(p));
  }
  return userPerms.includes(permission);
}
