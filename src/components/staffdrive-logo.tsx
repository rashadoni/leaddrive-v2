/** StaffDrive's mark and name, as on staffdrive.app. The text takes the colour around it. */
export function StaffDriveMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 34 34" className={className} aria-hidden="true">
      <rect width="34" height="34" rx="10" fill="#d9421f" />
      <circle cx="17" cy="11.5" r="4.6" fill="#fff" />
      <path d="M7.5 27c.6-6 4.6-8.8 9.5-8.8s8.9 2.8 9.5 8.8z" fill="#ffc533" />
    </svg>
  )
}

export function StaffDriveLogo({ className = "", size = "sm" }: { className?: string; size?: "sm" | "md" }) {
  return (
    <span className={`flex items-center gap-2.5 font-bold tracking-tight ${size === "md" ? "text-[21px]" : "text-lg"} ${className}`}>
      <StaffDriveMark className={size === "md" ? "h-9 w-9 shrink-0" : "h-7 w-7 shrink-0"} />
      StaffDrive
    </span>
  )
}
