"use client"

import * as React from "react"

import AppSidebar from "@/components/app-sidebar"
import SiteHeader from "@/components/site-header"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delay={150}>
      <SidebarProvider className="h-svh max-h-svh overflow-hidden bg-background">
        <AppSidebar />
        <SidebarInset className="min-h-0 overflow-hidden">
          <SiteHeader />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
