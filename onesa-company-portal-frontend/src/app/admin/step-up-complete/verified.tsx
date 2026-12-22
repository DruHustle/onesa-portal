"use client";
import { useEffect } from "react";
import { completionMessage } from "@/lib/managed-operation";

/** Tells the Portal window that opened this one that the verification finished. */
export function OperationVerified() {
  useEffect(() => { if (window.opener) window.opener.postMessage(completionMessage, window.location.origin); }, []);
  return null;
}
