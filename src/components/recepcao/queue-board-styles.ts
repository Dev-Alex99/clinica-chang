export function getWaitTimeBadgeClasses(minutes: number): string {
  if (minutes >= 30) {
    return "bg-danger-50 text-danger-800 border-danger-200";
  }
  if (minutes >= 15) {
    return "bg-warning-50 text-warning-900 border-warning-200";
  }
  return "bg-success-50 text-success-800 border-success-200";
}
