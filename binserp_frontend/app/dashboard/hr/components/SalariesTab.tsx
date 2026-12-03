"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo } from 'react';
import { 
    Search, FileSpreadsheet, FileText, Calendar, IndianRupee, 
    Calculator, RefreshCw, CheckSquare, Square, Download, 
    AlertCircle, CheckCircle, ChevronDown, ChevronLeft, Clock, Users, 
    Layers, Briefcase, Zap, ShieldAlert, Edit, Trash2, 
    Filter, X, Check, ArrowUpRight, Eye, EyeOff, LayoutDashboard, Sparkles
} from 'lucide-react';
import axios from 'axios';
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { Employee, Salary } from '../types/hr.types';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import EditSalaryModal from './modals/EditSalaryModal';
import DailyLogsModal, { DayStatus } from './modals/DailyLogsModal';
import ExcelColumnFilter from './ExcelColumnFilter';
import { API_BASE_URL } from '@/src/utils/config';
import { formatWorkDuration } from '@/src/utils/attendanceUtils';
import {
    exportAllSalariesCompanyExcel,
    exportSingleSalaryCompanyExcel,
    exportMonthlySalaryStatementExcel,
    computeCompanySalarySheetData
} from '@/src/utils/companySalaryExcelHelper';
import {
    exportAllSalariesCompanyPDF,
    exportSingleSalaryCompanyPDF,
    exportMonthlySalaryStatementPDF
} from '@/src/utils/companySalaryPdfHelper';
import AttendanceValidationTab from './AttendanceValidationTab';
import MonthlyAttendanceValidationModal from './modals/MonthlyAttendanceValidationModal';
import EditSalaryPageView from './EditSalaryPageView';

const months = [
    "January", "February", "March", "April", "May", "June", 
    "July", "August", "September", "October", "November", "December"
];

interface EnrichedEmployeeRow {
    employee: Employee;
    calendarData: DayStatus[];
    totalMonthDays: number;
    workedDays: number;
    payableDays: number;
    actualAbsentDays: number;
    weeklyOffsCount: number;
    holidaysCount: number;
    isOTApplicable: boolean;
    totalOtHours: number;
    otPay: number;
    grossPay: number;
    baseGrossSalary: number;
    baseSalary?: number;
    perDaySalary?: number;
    otHourlyRate?: number;
    otMultiplier?: number;
    dailyDivisorBasis?: string;
    divisor?: number;
    standardHours?: number;
    pfDeduction: number;
    esiDeduction: number;
    employerPF: number;
    employerESI: number;
    professionalTax: number;
    netPay: number;
    hasGenerated: boolean;
    existingSalaryId?: string;
    totalDutyHours: number;
    baseHourlyRate: number;
    casualLeaveConsumed: number;
    sickLeaveConsumed: number;
    compOffConsumed: number;
    compOffAccrued: number;
    validationStatus?: {
        isFullyValidated: boolean;
        validatedDays: number;
        pendingDays: number;
    };
}

export default function SalariesTab() {
    // 1. Navigation & Period Selection
    const [activeMainTab, setActiveMainTab] = useState<'validation' | 'calculation' | 'saved'>('validation');
    const [month, setMonth] = useState(months[new Date().getMonth()]);
    const [year, setYear] = useState(new Date().getFullYear());
    const [showDashboard, setShowDashboard] = useState(false);
    const [validationSummaries, setValidationSummaries] = useState<any[]>([]);
    const [validationModalEmployeeId, setValidationModalEmployeeId] = useState<string | null>(null);
    const [isValidationModalOpen, setIsValidationModalOpen] = useState(false);

    // 2. Raw Data State
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
    const [holidays, setHolidays] = useState<any[]>([]);
    const [savedSalaries, setSavedSalaries] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [loadingSaved, setLoadingSaved] = useState(false);

    // Overrides for manual punches per employee before generating
    const [employeeOverrides, setEmployeeOverrides] = useState<Record<string, DayStatus[]>>({});

    // 3. Selection State for Bulk Generation
    const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
    const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
    const [isGeneratingBulk, setIsGeneratingBulk] = useState(false);
    const [overwriteExisting, setOverwriteExisting] = useState(false);
    const [isStatementDropdownOpen, setIsStatementDropdownOpen] = useState(false);
    const [bulkGenerationResult, setBulkGenerationResult] = useState<any>(null);

    // 4. Modals & Review State
    const [editingSalaryData, setEditingSalaryData] = useState<any>(null);
    const [dailyLogsModalEmployee, setDailyLogsModalEmployee] = useState<Employee | null>(null);
    const [selectedEmployeeForSalaryEdit, setSelectedEmployeeForSalaryEdit] = useState<EnrichedEmployeeRow | null>(null);

    // 5. Company Branding State
    const [companyLogo, setCompanyLogo] = useState<string | null>(null);
    const [companyName, setCompanyName] = useState<string | null>(null);
    const [companyAddress, setCompanyAddress] = useState<string | null>(null);
    const [currency, setCurrency] = useState('₹');

    // 6. Excel Column Filters State for GENERATOR Tab
    const [genSearchTerm, setGenSearchTerm] = useState('');
    const [genSortConfig, setGenSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
    const [colFilterGenEmployee, setColFilterGenEmployee] = useState<string[]>([]);
    const [colFilterGenType, setColFilterGenType] = useState<string[]>([]);
    const [colFilterGenDept, setColFilterGenDept] = useState<string[]>([]);
    const [colFilterGenDesig, setColFilterGenDesig] = useState<string[]>([]);
    // User requirement: status active & inactive, by default should be ACTIVE
    const [colFilterGenStatus, setColFilterGenStatus] = useState<string[]>(['Active']);
    const [colFilterGenDays, setColFilterGenDays] = useState<string[]>([]);
    const [colFilterGenOT, setColFilterGenOT] = useState<string[]>([]);
    const [colFilterGenGross, setColFilterGenGross] = useState<string[]>([]);
    const [colFilterGenNet, setColFilterGenNet] = useState<string[]>([]);
    const [colFilterGenGenStatus, setColFilterGenGenStatus] = useState<string[]>([]);
    const [colFilterGenMasterSalary, setColFilterGenMasterSalary] = useState<string[]>([]);
    const [colFilterGenPerDaySalary, setColFilterGenPerDaySalary] = useState<string[]>([]);
    const [colFilterGenOtRate, setColFilterGenOtRate] = useState<string[]>([]);

    // 7. Excel Column Filters State for SAVED Tab
    const [savedSortConfig, setSavedSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
    const [colFilterSavedEmployee, setColFilterSavedEmployee] = useState<string[]>([]);
    const [colFilterSavedType, setColFilterSavedType] = useState<string[]>([]);
    const [colFilterSavedDept, setColFilterSavedDept] = useState<string[]>([]);
    const [colFilterSavedDesig, setColFilterSavedDesig] = useState<string[]>([]);
    const [colFilterSavedDays, setColFilterSavedDays] = useState<string[]>([]);
    const [colFilterSavedOT, setColFilterSavedOT] = useState<string[]>([]);
    const [colFilterSavedBasic, setColFilterSavedBasic] = useState<string[]>([]);
    const [colFilterSavedOTPay, setColFilterSavedOTPay] = useState<string[]>([]);
    const [colFilterSavedNet, setColFilterSavedNet] = useState<string[]>([]);
    const [colFilterSavedRecordStatus, setColFilterSavedRecordStatus] = useState<string[]>([]);
    const [savedSearchTerm, setSavedSearchTerm] = useState('');

    const formatPunchTime = (timeStr?: string | Date) => {
        if (!timeStr) return '-';
        try {
            const d = new Date(timeStr);
            if (isNaN(d.getTime())) return '-';
            return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
        } catch {
            return '-';
        }
    };

    const getDailyOtHours = (hours: number, dayName: string, isHoliday: boolean, emp: any) => {
        if (!emp?.isOTApplicable) return 0;
        const standardHours = emp?.standardWorkingHours || 9;
        const weeklyOff = Array.isArray(emp?.weeklyOff) ? emp.weeklyOff : [emp?.weeklyOff || "Sunday"];
        const holidayWorkPolicy = emp?.holidayWorkPolicy || "Overtime";
        const weekOffWorkPolicy = emp?.weekOffWorkPolicy || "Overtime";

        const daysMap: Record<string, string> = {
            'Sun': 'Sunday', 'Mon': 'Monday', 'Tue': 'Tuesday',
            'Wed': 'Wednesday', 'Thu': 'Thursday', 'Fri': 'Friday', 'Sat': 'Saturday'
        };
        const fullDayName = daysMap[dayName] || dayName;
        const isWeeklyOff = weeklyOff.includes(fullDayName);

        if (isWeeklyOff) {
            return weekOffWorkPolicy === "Overtime" ? hours : 0;
        }
        if (isHoliday) {
            return holidayWorkPolicy === "Overtime" ? hours : 0;
        }
        return Math.max(0, Number((hours - standardHours).toFixed(2)));
    };

    // Fetch Initial Employees & Branding (Company Name from Master)
    useEffect(() => {
        const fetchInitialData = async () => {
            try {
                const token = getSessionAuthFlag();
                const [empRes, storeCompRes, compRes, prefixRes] = await Promise.all([
                    axios.get(`${API_BASE_URL}/api/hr/employee`, { headers: { Authorization: `Bearer ${token}` } }),
                    axios.get(`${API_BASE_URL}/api/store/company-info`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
                    axios.get(`${API_BASE_URL}/api/company/me`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null),
                    axios.get(`${API_BASE_URL}/api/hr-prefix`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
                ]);
                setEmployees(empRes.data.employees || []);
                const storeInfo = storeCompRes?.data?.data || storeCompRes?.data;
                const masterCompName =
                    storeInfo?.companyName ||
                    storeInfo?.legalName ||
                    storeInfo?.tradeName ||
                    prefixRes?.data?.settings?.companyName ||
                    compRes?.data?.companyName ||
                    compRes?.data?.name ||
                    "";
                if (masterCompName) {
                    setCompanyName(masterCompName);
                }
                if (prefixRes?.data?.settings?.companyLogo || storeInfo?.logo) {
                    setCompanyLogo(prefixRes?.data?.settings?.companyLogo || storeInfo?.logo);
                }
                if (prefixRes?.data?.settings?.companyAddress || storeInfo?.billingAddress) {
                    setCompanyAddress(prefixRes?.data?.settings?.companyAddress || storeInfo?.billingAddress);
                }
                if (prefixRes?.data?.settings?.currency) setCurrency(prefixRes.data.settings.currency);
                else setCurrency('₹');
            } catch (err) {
                console.error("Error loading initial data", err);
            }
        };
        fetchInitialData();
    }, []);

    // Load Month Attendance, Holidays, and Saved Salaries whenever Month or Year changes
    const fetchMonthData = async () => {
        setLoading(true);
        try {
            const token = getSessionAuthFlag();
            const monthIndex = months.indexOf(month);
            const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

            const start = new Date(year, monthIndex, 1).toISOString();
            const end = new Date(year, monthIndex, daysInMonth, 23, 59, 59).toISOString();

            const [attRes, holRes, salRes, valSummaryRes] = await Promise.all([
                axios.get(`${API_BASE_URL}/api/hr/attendance`, {
                    headers: { Authorization: `Bearer ${token}` },
                    params: { startDate: start, endDate: end }
                }),
                axios.get(`${API_BASE_URL}/api/hr/holiday?year=${year}&month=${monthIndex + 1}`, {
                    headers: { Authorization: `Bearer ${token}` }
                }).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/hr/salary`, {
                    headers: { Authorization: `Bearer ${token}` },
                    params: { month, year }
                }).catch(() => ({ data: [] })),
                axios.get(`${API_BASE_URL}/api/hr/attendance-validation/month-summary`, {
                    headers: { Authorization: `Bearer ${token}` },
                    params: { month, year }
                }).catch(() => ({ data: { summaries: [] } }))
            ]);

            setAttendanceRecords(attRes.data.attendance || []);
            setHolidays(holRes.data || []);
            setSavedSalaries(salRes.data || []);
            setValidationSummaries(valSummaryRes.data?.summaries || []);
        } catch (error) {
            console.error("Error loading monthly attendance & salary data:", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchMonthData();
    }, [month, year]);

    // Live multi-employee calculation engine
    const calculatedRows: EnrichedEmployeeRow[] = useMemo(() => {
        const monthIndex = months.indexOf(month);
        const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

        // Index attendance by employee ID
        const attByEmp = new Map<string, any[]>();
        attendanceRecords.forEach(rec => {
            const empId = rec.employee?._id || (typeof rec.employee === 'string' ? rec.employee : null);
            if (empId) {
                if (!attByEmp.has(empId)) attByEmp.set(empId, []);
                attByEmp.get(empId)!.push(rec);
            }
        });

        // Index saved salaries by employee ID
        const savedByEmp = new Map<string, any>();
        savedSalaries.forEach(sal => {
            const empId = sal.employee?._id || (typeof sal.employee === 'string' ? sal.employee : null);
            if (empId) savedByEmp.set(empId, sal);
        });

        // Index validation summaries by employee ID
        const valByEmp = new Map<string, any>();
        validationSummaries.forEach(val => {
            if (val.employeeId) valByEmp.set(val.employeeId.toString(), val);
        });

        return employees.map(emp => {
            const empId = emp._id;
            const empAttList = attByEmp.get(empId) || [];
            const savedSal = savedByEmp.get(empId);

            // If manual overrides exist for this employee, use them; otherwise construct calendar from DB
            let calendar: DayStatus[] = [];
            if (employeeOverrides[empId] && employeeOverrides[empId].length === daysInMonth) {
                calendar = employeeOverrides[empId];
            } else {
                for (let d = 1; d <= daysInMonth; d++) {
                    const dateObj = new Date(year, monthIndex, d);
                    const dateStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });

                    const record = empAttList.find((r: any) => {
                        const rDate = new Date(r.date);
                        return rDate.getDate() === d &&
                            rDate.getMonth() === monthIndex &&
                            rDate.getFullYear() === year;
                    });

                    const holiday = holidays.find(h => {
                        const hDate = new Date(h.date);
                        return hDate.getDate() === d &&
                            hDate.getMonth() === monthIndex &&
                            hDate.getFullYear() === year;
                    });

                    let defaultStatus = record ? record.status : 'Absent';
                    if (!record && holiday) defaultStatus = 'Holiday';

                    let computedHours = record?.hoursWorked || 0;
                    if (!computedHours && record?.checkIn?.time && record?.checkOut?.time) {
                        const diff = new Date(record.checkOut.time).getTime() - new Date(record.checkIn.time).getTime();
                        computedHours = Number((diff / (1000 * 60 * 60)).toFixed(2));
                    }

                    const dailyOt = getDailyOtHours(computedHours, dayName, Boolean(holiday), emp);

                    calendar.push({
                        date: dateStr,
                        day: d,
                        dayName: dayName,
                        originalStatus: defaultStatus,
                        originalCheckIn: record?.checkIn?.time,
                        originalCheckOut: record?.checkOut?.time,
                        originalHours: computedHours,
                        otHours: dailyOt,
                        manualStatus: defaultStatus,
                        manualHours: computedHours,
                        manualOtHours: dailyOt,
                        useManual: false
                    });
                }
            }

            const valSummary = valByEmp.get(empId.toString());

            // If validated logs exist in DB, integrate them directly into calendar
            if (valSummary?.validatedLogs && valSummary.validatedLogs.length > 0) {
                const valMap = new Map();
                valSummary.validatedLogs.forEach((vl: any) => valMap.set(vl.day, vl));
                calendar = calendar.map(d => {
                    const vl = valMap.get(d.day);
                    if (vl) {
                        return {
                            ...d,
                            originalStatus: vl.status,
                            manualStatus: vl.status,
                            manualHours: vl.dutyHours || 0,
                            manualOtHours: vl.otHours || 0,
                            useManual: true
                        };
                    }
                    return d;
                });
            }

            // Calculate Employee Month Stats
            const standardHours = emp?.standardWorkingHours || 9;
            const weeklyOff = Array.isArray(emp?.weeklyOff) ? emp.weeklyOff : [emp?.weeklyOff || "Sunday"];
            const holidayWorkPolicy = emp?.holidayWorkPolicy || "Overtime";
            const weekOffWorkPolicy = emp?.weekOffWorkPolicy || "Overtime";

            let weeklyOffsCount = 0;
            let actualAbsentDays = 0;
            let workedDays = 0;
            let totalDutyHours = 0;
            let totalOtHours = 0;
            let compOffAccrued = 0;
            let casualLeaveConsumed = 0;
            let sickLeaveConsumed = 0;
            let compOffConsumed = 0;
            let holidaysCount = 0;

            calendar.forEach(day => {
                const dateObj = new Date(day.date);
                const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
                const isWeeklyOff = weeklyOff.includes(days[dateObj.getDay()]);
                if (isWeeklyOff) weeklyOffsCount++;

                const status = day.useManual ? day.manualStatus : day.originalStatus;
                const hours = day.useManual ? day.manualHours : (day.originalHours || 0);

                totalDutyHours += hours;

                const isPublicHoliday = day.originalStatus === 'Holiday' || day.manualStatus === 'Holiday';
                if (isPublicHoliday) holidaysCount++;

                if (!isWeeklyOff && !isPublicHoliday) {
                    if (status === 'Absent') actualAbsentDays += 1;
                    else if (status === 'HalfDay') actualAbsentDays += 0.5;
                }

                if (status === 'Present') workedDays += 1;
                else if (status === 'HalfDay') workedDays += 0.5;

                if (status === 'CL') casualLeaveConsumed += 1;
                if (status === 'SL') sickLeaveConsumed += 1;
                if (status === 'CO') compOffConsumed += 1;

                if (isWeeklyOff) {
                    if (hours > 0) {
                        if (weekOffWorkPolicy === "Overtime") totalOtHours += hours;
                        else compOffAccrued += (hours / standardHours);
                    }
                } else if (isPublicHoliday) {
                    if (hours > 0) {
                        if (holidayWorkPolicy === "Overtime") totalOtHours += hours;
                        else compOffAccrued += (hours / standardHours);
                    }
                } else {
                    if (hours > standardHours) {
                        totalOtHours += (hours - standardHours);
                    }
                }
            });

            const divisor = daysInMonth;
            const dailyDivisorBasis = 'TotalMonthDays';

            // Proportionate Week-Off Rule:
            // Active working days = Present + HalfDay(0.5) + Paid Holidays + Paid Leaves
            // > 20 working days => all week-offs paid; <= 20 working days => 1 paid week-off per 6 working days
            const activeWorkingDays = workedDays + holidaysCount + casualLeaveConsumed + sickLeaveConsumed + compOffConsumed;
            const paidWeekOffDays = activeWorkingDays > 20
                ? weeklyOffsCount
                : Math.min(weeklyOffsCount, Math.floor(activeWorkingDays / 6));

            const payableDays = Math.min(daysInMonth, activeWorkingDays + paidWeekOffDays);
            const absentHours = actualAbsentDays * standardHours;

            // Fixed Salary Base (Fixed Salary === Total Salary)
            const masterComponentSum =
                (emp?.salary?.basic || 0) +
                (emp?.salary?.specialAllowance || 0) +
                (emp?.salary?.hra || 0) +
                (emp?.salary?.conveyance || 0) +
                (emp?.salary?.medical || 0);
            const baseSalary = emp?.salary?.grossSalary || masterComponentSum || emp?.salary?.basic || 0;
            const basicSalaryForOt = emp?.salary?.basic || Math.round(baseSalary * 0.60);

            const baseHourlyRate = divisor > 0 && standardHours > 0 ? (baseSalary / divisor) / standardHours : 0;

            // Overtime Pay Calculation (Only when isOTApplicable === true)
            // Base OT Rate = Basic Salary / Total Month Days / Applicable Working Hours
            // Absent working hours shift from Main OT Multiplier to Absent OT Rate Multiplier
            const isOT = Boolean(emp?.isOTApplicable);
            const mainOTRateMultiplier = Number(emp?.salary?.otRate) || 1.5;
            const absentOTRateMultiplier = Number(emp?.absentOTRate) || 1.0;

            const otHourlyRate = divisor > 0 && standardHours > 0 ? (basicSalaryForOt / divisor) / standardHours : 0;

            let otPay = 0;
            if (isOT && totalOtHours > 0) {
                const shiftedAbsentOtHours = actualAbsentDays > 0
                    ? Math.min(totalOtHours, absentHours)
                    : 0;
                const mainOtHours = Math.max(0, totalOtHours - shiftedAbsentOtHours);

                if (mainOTRateMultiplier <= 1.0) {
                    otPay = totalOtHours * otHourlyRate * mainOTRateMultiplier;
                } else {
                    const singlePay = Math.round(shiftedAbsentOtHours * otHourlyRate * absentOTRateMultiplier);
                    const multPay = Math.round(mainOtHours * otHourlyRate * mainOTRateMultiplier);
                    otPay = singlePay + multPay;
                }
            } else {
                totalOtHours = 0;
                otPay = 0;
            }

            // Deductions & Pay
            const ratio = divisor > 0 ? (payableDays / divisor) : 0;
            const earnedBasic = (emp?.salary?.basic || 0) * ratio;
            const earnedGross = payableDays >= daysInMonth ? baseSalary : Math.round((baseSalary / divisor) * payableDays);

            const isPFApplicable = emp?.salary?.isPFApplicable || false;
            const isESIApplicable = emp?.salary?.isESIApplicable || false;
            const isPTApplicable = emp?.salary?.isPTApplicable || false;

            const pfDeduction = (emp?.salary?.pf && emp.salary.pf > 0)
                ? emp.salary.pf
                : (isPFApplicable ? earnedBasic * 0.12 : 0);

            const esiDeduction = (emp?.salary?.esi && emp.salary.esi > 0)
                ? emp.salary.esi
                : (isESIApplicable ? earnedGross * 0.0075 : 0);

            const employerPF = isPFApplicable ? earnedBasic * 0.12 : 0;
            const employerESI = isESIApplicable ? earnedGross * 0.0325 : 0;

            const pt = (emp?.salary?.professionalTax && emp.salary.professionalTax > 0)
                ? emp.salary.professionalTax
                : (isPTApplicable ? 200 : 0);

            const grossPay = earnedGross;
            const netPay = Math.round(grossPay + otPay - (pfDeduction + esiDeduction + pt));

            return {
                employee: emp,
                calendarData: calendar,
                totalMonthDays: daysInMonth,
                workedDays,
                payableDays: Math.round(payableDays * 10) / 10,
                actualAbsentDays,
                weeklyOffsCount,
                holidaysCount,
                isOTApplicable: isOT,
                totalOtHours: Math.round(totalOtHours * 10) / 10,
                otPay: Math.round(otPay),
                grossPay: Math.round(grossPay),
                baseGrossSalary: emp?.salary?.grossSalary || baseSalary,
                baseSalary,
                perDaySalary: divisor > 0 ? Math.round(baseSalary / divisor) : 0,
                otHourlyRate: Math.round(otHourlyRate * 10) / 10,
                otMultiplier: mainOTRateMultiplier,
                dailyDivisorBasis,
                divisor,
                standardHours,
                pfDeduction: Math.round(pfDeduction),
                esiDeduction: Math.round(esiDeduction),
                employerPF: Math.round(employerPF),
                employerESI: Math.round(employerESI),
                professionalTax: pt,
                netPay,
                hasGenerated: Boolean(savedSal),
                existingSalaryId: savedSal?._id,
                totalDutyHours: Math.round(totalDutyHours * 10) / 10,
                baseHourlyRate,
                casualLeaveConsumed,
                sickLeaveConsumed,
                compOffConsumed,
                compOffAccrued,
                validationStatus: {
                    isFullyValidated: Boolean(valSummary?.isFullyValidated),
                    validatedDays: valSummary?.validatedDays || 0,
                    pendingDays: valSummary?.pendingDays ?? daysInMonth,
                }
            };
        });
    }, [employees, attendanceRecords, holidays, savedSalaries, validationSummaries, employeeOverrides, month, year]);

    // Check if any filter is active in generator
    const isAnyGenFilterActive = useMemo(() => {
        return (
            genSearchTerm.trim().length > 0 ||
            colFilterGenEmployee.length > 0 ||
            colFilterGenType.length > 0 ||
            colFilterGenDept.length > 0 ||
            colFilterGenDesig.length > 0 ||
            (colFilterGenStatus.length > 0 && !(colFilterGenStatus.length === 1 && colFilterGenStatus[0] === 'Active')) ||
            colFilterGenDays.length > 0 ||
            colFilterGenOT.length > 0 ||
            colFilterGenGross.length > 0 ||
            colFilterGenNet.length > 0 ||
            colFilterGenGenStatus.length > 0 ||
            colFilterGenMasterSalary.length > 0 ||
            colFilterGenPerDaySalary.length > 0 ||
            colFilterGenOtRate.length > 0 ||
            Boolean(genSortConfig)
        );
    }, [
        genSearchTerm, colFilterGenEmployee, colFilterGenType, colFilterGenDept,
        colFilterGenDesig, colFilterGenStatus, colFilterGenDays, colFilterGenOT,
        colFilterGenGross, colFilterGenNet, colFilterGenGenStatus,
        colFilterGenMasterSalary, colFilterGenPerDaySalary, colFilterGenOtRate,
        genSortConfig
    ]);

    const handleResetGenFilters = () => {
        setGenSearchTerm('');
        setColFilterGenEmployee([]);
        setColFilterGenType([]);
        setColFilterGenDept([]);
        setColFilterGenDesig([]);
        setColFilterGenStatus(['Active']); // keep active as default
        setColFilterGenDays([]);
        setColFilterGenOT([]);
        setColFilterGenGross([]);
        setColFilterGenNet([]);
        setColFilterGenGenStatus([]);
        setColFilterGenMasterSalary([]);
        setColFilterGenPerDaySalary([]);
        setColFilterGenOtRate([]);
        setGenSortConfig(null);
    };

    // Filter & Sort for Generator Table
    const filteredGeneratorRows = useMemo(() => {
        let list = calculatedRows.filter(row => {
            const emp = row.employee;
            const empDisplay = `${emp.name} (${emp.employeeId})`;
            const empType = emp.employeeType || 'Full-Time';
            const dept = emp.department || '(Blanks)';
            const desig = emp.designation || '(Blanks)';
            const st = emp.status || (emp.isActive ? 'Active' : 'Inactive');
            const daysStr = `${row.payableDays} Days`;
            const otStr = row.isOTApplicable ? 'Yes' : 'No';
            const genStr = row.hasGenerated ? 'Generated' : 'Pending';
            const masterSalStr = `₹ ${(row.baseGrossSalary || 0).toLocaleString('en-IN')}`;
            const perDayStr = `₹ ${row.perDaySalary || 0}`;
            const otRateStr = row.isOTApplicable ? `₹ ${row.otHourlyRate || 0}/hr` : 'N/A';

            if (genSearchTerm.trim()) {
                const term = genSearchTerm.toLowerCase();
                const name = (emp.name || '').toLowerCase();
                const empId = (emp.employeeId || '').toLowerCase();
                const d = (emp.department || '').toLowerCase();
                const ds = (emp.designation || '').toLowerCase();
                if (!name.includes(term) && !empId.includes(term) && !d.includes(term) && !ds.includes(term)) {
                    return false;
                }
            }

            if (colFilterGenEmployee.length > 0 && !colFilterGenEmployee.includes(empDisplay) && !colFilterGenEmployee.includes(emp.name)) return false;
            if (colFilterGenType.length > 0 && !colFilterGenType.includes(empType)) return false;
            if (colFilterGenDept.length > 0 && !colFilterGenDept.includes(dept)) return false;
            if (colFilterGenDesig.length > 0 && !colFilterGenDesig.includes(desig)) return false;
            if (colFilterGenStatus.length > 0 && !colFilterGenStatus.includes(st)) return false;
            if (colFilterGenDays.length > 0 && !colFilterGenDays.includes(daysStr)) return false;
            if (colFilterGenOT.length > 0 && !colFilterGenOT.includes(otStr)) return false;
            if (colFilterGenGross.length > 0 && !colFilterGenGross.includes(`₹ ${row.grossPay.toLocaleString('en-IN')}`)) return false;
            if (colFilterGenNet.length > 0 && !colFilterGenNet.includes(`₹ ${row.netPay.toLocaleString('en-IN')}`)) return false;
            if (colFilterGenGenStatus.length > 0 && !colFilterGenGenStatus.includes(genStr)) return false;
            if (colFilterGenMasterSalary.length > 0 && !colFilterGenMasterSalary.includes(masterSalStr)) return false;
            if (colFilterGenPerDaySalary.length > 0 && !colFilterGenPerDaySalary.includes(perDayStr)) return false;
            if (colFilterGenOtRate.length > 0 && !colFilterGenOtRate.includes(otRateStr)) return false;

            return true;
        });

        // Sorting
        if (genSortConfig) {
            const { key, direction } = genSortConfig;
            list = [...list].sort((a, b) => {
                let valA: any = '';
                let valB: any = '';

                if (key === 'employee') {
                    valA = a.employee.name.toLowerCase();
                    valB = b.employee.name.toLowerCase();
                } else if (key === 'employeeType') {
                    valA = (a.employee.employeeType || '').toLowerCase();
                    valB = (b.employee.employeeType || '').toLowerCase();
                } else if (key === 'department') {
                    valA = (a.employee.department || '').toLowerCase();
                    valB = (b.employee.department || '').toLowerCase();
                } else if (key === 'designation') {
                    valA = (a.employee.designation || '').toLowerCase();
                    valB = (b.employee.designation || '').toLowerCase();
                } else if (key === 'status') {
                    valA = (a.employee.status || '').toLowerCase();
                    valB = (b.employee.status || '').toLowerCase();
                } else if (key === 'workingDays') {
                    valA = a.payableDays;
                    valB = b.payableDays;
                } else if (key === 'masterSalary') {
                    valA = a.baseGrossSalary;
                    valB = b.baseGrossSalary;
                } else if (key === 'perDaySalary') {
                    valA = a.perDaySalary || 0;
                    valB = b.perDaySalary || 0;
                } else if (key === 'otRate') {
                    valA = a.otHourlyRate || 0;
                    valB = b.otHourlyRate || 0;
                } else if (key === 'otApplied') {
                    valA = a.isOTApplicable ? 1 : 0;
                    valB = b.isOTApplicable ? 1 : 0;
                } else if (key === 'grossPay') {
                    valA = a.grossPay;
                    valB = b.grossPay;
                } else if (key === 'netPay') {
                    valA = a.netPay;
                    valB = b.netPay;
                } else if (key === 'genStatus') {
                    valA = a.hasGenerated ? 1 : 0;
                    valB = b.hasGenerated ? 1 : 0;
                }

                if (typeof valA === 'number' && typeof valB === 'number') {
                    return direction === 'asc' ? valA - valB : valB - valA;
                }
                return direction === 'asc' ? String(valA).localeCompare(String(valB)) : String(valB).localeCompare(String(valA));
            });
        }

        return list;
    }, [
        calculatedRows, genSearchTerm, colFilterGenEmployee, colFilterGenType, colFilterGenDept,
        colFilterGenDesig, colFilterGenStatus, colFilterGenDays, colFilterGenOT,
        colFilterGenGross, colFilterGenNet, colFilterGenGenStatus,
        colFilterGenMasterSalary, colFilterGenPerDaySalary, colFilterGenOtRate,
        genSortConfig
    ]);

    // Checkbox multi-select logic
    const isAllVisibleSelected = useMemo(() => {
        if (filteredGeneratorRows.length === 0) return false;
        return filteredGeneratorRows.every(r => selectedEmployeeIds.includes(r.employee._id));
    }, [filteredGeneratorRows, selectedEmployeeIds]);

    const handleToggleSelectAllVisible = () => {
        if (isAllVisibleSelected) {
            const visibleIds = new Set(filteredGeneratorRows.map(r => r.employee._id));
            setSelectedEmployeeIds(prev => prev.filter(id => !visibleIds.has(id)));
        } else {
            const newSelected = new Set(selectedEmployeeIds);
            filteredGeneratorRows.forEach(r => newSelected.add(r.employee._id));
            setSelectedEmployeeIds(Array.from(newSelected));
        }
    };

    const handleToggleSelectRow = (empId: string) => {
        setSelectedEmployeeIds(prev => 
            prev.includes(empId) ? prev.filter(id => id !== empId) : [...prev, empId]
        );
    };

    const handleSelectAllActivePending = () => {
        const pendingActive = calculatedRows
            .filter(r => (r.employee.status === 'Active' || r.employee.isActive) && !r.hasGenerated)
            .map(r => r.employee._id);
        setSelectedEmployeeIds(pendingActive);
    };

    // Bulk Generation Handlers
    const handleTriggerBulkGenerate = () => {
        if (selectedEmployeeIds.length === 0) {
            alert("Please select at least one employee from the list to generate salaries.");
            return;
        }

        // Strict Mode Check: All selected employees must have all month days validated
        const unvalidatedSelected = calculatedRows.filter(
            r => selectedEmployeeIds.includes(r.employee._id) && !r.validationStatus?.isFullyValidated
        );

        if (unvalidatedSelected.length > 0) {
            alert(
                `Strict Mode: ${unvalidatedSelected.length} of the selected employees have unvalidated attendance days for ${month} ${year}. All days must be validated by HR in the Attendance Validation tab before salary generation can proceed.`
            );
            return;
        }

        setBulkGenerationResult(null);
        setIsBulkModalOpen(true);
    };

    const handleOpenBulkModalFromValidation = (empIds?: string[]) => {
        if (empIds && empIds.length > 0) {
            setSelectedEmployeeIds(empIds);
        } else {
            const fullyValIds = calculatedRows
                .filter(r => r.validationStatus?.isFullyValidated)
                .map(r => r.employee._id);
            if (fullyValIds.length === 0) {
                alert(`No employees have their full month attendance validated for ${month} ${year} yet. Please validate attendance in the Attendance Validation tab first.`);
                return;
            }
            setSelectedEmployeeIds(fullyValIds);
        }
        setBulkGenerationResult(null);
        setIsBulkModalOpen(true);
    };

    const handleConfirmBulkGenerate = async () => {
        setIsGeneratingBulk(true);
        try {
            const token = getSessionAuthFlag();
            const selectedRows = calculatedRows.filter(r => selectedEmployeeIds.includes(r.employee._id));

            const payloads = selectedRows.map(row => ({
                employeeId: row.employee._id,
                month,
                year,
                workingDays: row.totalMonthDays,
                presentDays: row.payableDays,
                totalDutyHours: row.totalDutyHours,
                totalOtHours: row.totalOtHours,
                otRatePH: row.baseHourlyRate,
                grossPay: row.grossPay,
                otPay: row.otPay,
                netPay: row.netPay,
                dailyLogs: row.calendarData,
                leavesConsumed: {
                    casualLeave: row.casualLeaveConsumed,
                    sickLeave: row.sickLeaveConsumed,
                    compOff: row.compOffConsumed
                },
                compOffAccrued: row.compOffAccrued,
                salaryComponents: {
                    basic: row.employee.salary?.basic || 0,
                    hra: row.employee.salary?.hra || 0,
                    conveyance: row.employee.salary?.conveyance || 0,
                    medical: row.employee.salary?.medical || 0,
                    specialAllowance: row.employee.salary?.specialAllowance || 0,
                    pf: row.pfDeduction,
                    esi: row.esiDeduction,
                    professionalTax: row.professionalTax
                },
                employerContributions: {
                    pf: row.employerPF,
                    esi: row.employerESI
                }
            }));

            const res = await axios.post(`${API_BASE_URL}/api/hr/salary/bulk`, {
                month,
                year,
                salaries: payloads,
                overwrite: overwriteExisting
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });

            setBulkGenerationResult(res.data);
            await fetchMonthData();
        } catch (error: any) {
            console.error("Bulk generation error:", error);
            const msg = error.response?.data?.message || error.message || "Failed to generate salaries";
            alert(`Bulk generation error: ${msg}`);
        } finally {
            setIsGeneratingBulk(false);
        }
    };

    // Filter & Sort for SAVED SALARIES Table
    const isAnySavedFilterActive = useMemo(() => {
        return (
            colFilterSavedEmployee.length > 0 ||
            colFilterSavedType.length > 0 ||
            colFilterSavedDept.length > 0 ||
            colFilterSavedDesig.length > 0 ||
            colFilterSavedDays.length > 0 ||
            colFilterSavedOT.length > 0 ||
            colFilterSavedBasic.length > 0 ||
            colFilterSavedOTPay.length > 0 ||
            colFilterSavedNet.length > 0 ||
            colFilterSavedRecordStatus.length > 0 ||
            Boolean(savedSearchTerm) ||
            Boolean(savedSortConfig)
        );
    }, [
        colFilterSavedEmployee, colFilterSavedType, colFilterSavedDept, colFilterSavedDesig,
        colFilterSavedDays, colFilterSavedOT, colFilterSavedBasic, colFilterSavedOTPay,
        colFilterSavedNet, colFilterSavedRecordStatus, savedSearchTerm, savedSortConfig
    ]);

    const handleResetSavedFilters = () => {
        setColFilterSavedEmployee([]);
        setColFilterSavedType([]);
        setColFilterSavedDept([]);
        setColFilterSavedDesig([]);
        setColFilterSavedDays([]);
        setColFilterSavedOT([]);
        setColFilterSavedBasic([]);
        setColFilterSavedOTPay([]);
        setColFilterSavedNet([]);
        setColFilterSavedRecordStatus([]);
        setSavedSearchTerm('');
        setSavedSortConfig(null);
    };

    const filteredSavedSalaries = useMemo(() => {
        let list = savedSalaries.filter(sal => {
            const emp = typeof sal.employee === 'string' 
                ? employees.find(e => e._id === sal.employee) || {} 
                : sal.employee || {};

            const empName = emp.name || 'Unknown';
            const empId = emp.employeeId || '';
            const empDisplay = `${empName} (${empId})`;
            const empType = emp.employeeType || 'Full-Time';
            const dept = emp.department || '(Blanks)';
            const desig = emp.designation || '(Blanks)';
            const daysStr = `${sal.presentDays} Days`;
            const otStr = emp.isOTApplicable ? 'Yes' : 'No';
            const recStatus = sal.status || 'Draft';

            // Global search input
            if (savedSearchTerm) {
                const term = savedSearchTerm.toLowerCase();
                const matchName = empName.toLowerCase().includes(term);
                const matchId = empId.toLowerCase().includes(term);
                const matchDept = dept.toLowerCase().includes(term);
                if (!matchName && !matchId && !matchDept) return false;
            }

            if (colFilterSavedEmployee.length > 0 && !colFilterSavedEmployee.includes(empDisplay) && !colFilterSavedEmployee.includes(empName)) return false;
            if (colFilterSavedType.length > 0 && !colFilterSavedType.includes(empType)) return false;
            if (colFilterSavedDept.length > 0 && !colFilterSavedDept.includes(dept)) return false;
            if (colFilterSavedDesig.length > 0 && !colFilterSavedDesig.includes(desig)) return false;
            if (colFilterSavedDays.length > 0 && !colFilterSavedDays.includes(daysStr)) return false;
            if (colFilterSavedOT.length > 0 && !colFilterSavedOT.includes(otStr)) return false;
            if (colFilterSavedRecordStatus.length > 0 && !colFilterSavedRecordStatus.includes(recStatus)) return false;

            return true;
        });

        // Saved Sorting
        if (savedSortConfig) {
            const { key, direction } = savedSortConfig;
            list = [...list].sort((a, b) => {
                const empA = typeof a.employee === 'string' ? employees.find(e => e._id === a.employee) : a.employee;
                const empB = typeof b.employee === 'string' ? employees.find(e => e._id === b.employee) : b.employee;

                let valA: any = '';
                let valB: any = '';

                if (key === 'employee') {
                    valA = (empA?.name || '').toLowerCase();
                    valB = (empB?.name || '').toLowerCase();
                } else if (key === 'department') {
                    valA = (empA?.department || '').toLowerCase();
                    valB = (empB?.department || '').toLowerCase();
                } else if (key === 'designation') {
                    valA = (empA?.designation || '').toLowerCase();
                    valB = (empB?.designation || '').toLowerCase();
                } else if (key === 'employeeType') {
                    valA = (empA?.employeeType || '').toLowerCase();
                    valB = (empB?.employeeType || '').toLowerCase();
                } else if (key === 'presentDays') {
                    valA = a.presentDays || 0;
                    valB = b.presentDays || 0;
                } else if (key === 'basicPay') {
                    valA = a.grossSalary || 0;
                    valB = b.grossSalary || 0;
                } else if (key === 'otPay') {
                    valA = a.overtime?.amount || 0;
                    valB = b.overtime?.amount || 0;
                } else if (key === 'netPay') {
                    valA = a.netSalary || 0;
                    valB = b.netSalary || 0;
                } else if (key === 'recordStatus') {
                    valA = (a.status || '').toLowerCase();
                    valB = (b.status || '').toLowerCase();
                } else if (key === 'createdAt') {
                    valA = new Date(a.createdAt || 0).getTime();
                    valB = new Date(b.createdAt || 0).getTime();
                }

                if (typeof valA === 'number' && typeof valB === 'number') {
                    return direction === 'asc' ? valA - valB : valB - valA;
                }
                return direction === 'asc' ? String(valA).localeCompare(String(valB)) : String(valB).localeCompare(String(valA));
            });
        }

        return list;
    }, [
        savedSalaries, employees, savedSearchTerm, colFilterSavedEmployee,
        colFilterSavedType, colFilterSavedDept, colFilterSavedDesig, colFilterSavedDays,
        colFilterSavedOT, colFilterSavedRecordStatus, savedSortConfig
    ]);

    // EXCEL EXPORT for Saved Salaries
    const handleDownloadSavedExcel = () => {
        if (filteredSavedSalaries.length === 0) {
            alert("No saved salary records found to export.");
            return;
        }

        const excelRows = filteredSavedSalaries.map((sal, index) => {
            const empId = typeof sal.employee === 'string' ? sal.employee : sal.employee?._id;
            const fullEmp = employees.find(e => e._id === empId) || sal.employee || {};

            return {
                "S.No": index + 1,
                "Employee ID": fullEmp.employeeId || "-",
                "Employee Name": fullEmp.name || "Unknown",
                "Employee Type": fullEmp.employeeType || "Full-Time",
                "Department": fullEmp.department || "-",
                "Designation": fullEmp.designation || "-",
                "Month": sal.month,
                "Year": sal.year,
                "Present Days": sal.presentDays || 0,
                "Duty Hours": sal.totalDutyHours || 0,
                "OT Applicable": fullEmp.isOTApplicable ? "Yes" : "No",
                "OT Hours": sal.overtime?.hours || 0,
                "OT Hourly Rate (₹)": sal.otRatePH || sal.overtime?.rate || 0,
                "OT Pay (₹)": sal.overtime?.amount || 0,
                "Basic Pay (₹)": sal.salaryComponents?.basic || fullEmp.salary?.basic || 0,
                "HRA (₹)": sal.salaryComponents?.hra || fullEmp.salary?.hra || 0,
                "Conveyance (₹)": sal.salaryComponents?.conveyance || fullEmp.salary?.conveyance || 0,
                "Medical (₹)": sal.salaryComponents?.medical || fullEmp.salary?.medical || 0,
                "Special Allowance (₹)": sal.salaryComponents?.specialAllowance || fullEmp.salary?.specialAllowance || 0,
                "Gross Salary (₹)": sal.grossSalary || 0,
                "Employee PF (₹)": sal.salaryComponents?.pf || 0,
                "Employee ESI (₹)": sal.salaryComponents?.esi || 0,
                "Professional Tax (₹)": sal.salaryComponents?.professionalTax || 0,
                "Employer PF (₹)": sal.employerContributions?.pf || 0,
                "Employer ESI (₹)": sal.employerContributions?.esi || 0,
                "Net Salary (₹)": sal.netSalary || 0,
                "Status": sal.status || "Draft",
                "Generated Date": sal.createdAt ? new Date(sal.createdAt).toLocaleDateString() : "-",
                "Generated By": sal.generatedBy?.name || "System"
            };
        });

        const worksheet = XLSX.utils.json_to_sheet(excelRows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, `Salaries_${month}_${year}`);
        XLSX.writeFile(workbook, `Payroll_Salaries_${month}_${year}.xlsx`);
    };

    // Modern & Simple Light-Theme PDF Slip Download (Combined / Salary / Overtime)
    const handleDownloadSavedPDF = (salary: any, slipType: 'Combined' | 'Salary' | 'Overtime') => {
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const empId = typeof salary.employee === 'string' ? salary.employee : salary.employee?._id;
        const fullEmpData = employees.find(e => e._id === empId);
        const emp = fullEmpData || salary.employee || {};
        const pageW = doc.internal.pageSize.getWidth();
        const pageH = doc.internal.pageSize.getHeight();
        const margin = 10;
        const contentW = pageW - 2 * margin;

        const calc = computeCompanySalarySheetData(salary, emp, salary.month || month, Number(salary.year || year));
        const isOT = calc.isOTApplicable;
        const showOTColumn = isOT && slipType !== 'Salary';
        const cur = (currency === '₹' || !currency) ? 'Rs.' : currency;

        const textDark: [number, number, number] = [15, 23, 42];
        const textMuted: [number, number, number] = [100, 116, 139];
        const borderLight: [number, number, number] = [203, 213, 225];
        const headerFill: [number, number, number] = [248, 250, 252];

        // 1. Clean Light Header (No Dark Background)
        let curY = 10;
        const hasLogo = !!companyLogo;
        const logoSize = 13;

        if (hasLogo) {
            try {
                doc.addImage(companyLogo!, 'JPEG', margin, curY - 2, logoSize, logoSize, undefined, 'FAST');
            } catch { }
        }

        const nameX = hasLogo ? margin + logoSize + 3 : margin;
        doc.setTextColor(...textDark);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.text((companyName || 'Company').toUpperCase(), nameX, curY + 3);

        if (companyAddress) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7);
            doc.setTextColor(...textMuted);
            doc.text(companyAddress, nameX, curY + 7.5, { maxWidth: 95 });
        }

        // Right-aligned Document Title & Period
        const title = slipType === 'Overtime'
            ? 'MONTHLY OVERTIME STATEMENT'
            : slipType === 'Salary'
            ? 'MONTHLY SALARY SLIP'
            : 'SALARY & OVERTIME SLIP';

        doc.setTextColor(...textDark);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.text(title, pageW - margin, curY + 3, { align: 'right' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(...textMuted);
        doc.text(`Period: ${salary.month} ${salary.year}  |  Date: ${new Date().toLocaleDateString('en-IN')}`, pageW - margin, curY + 7.5, { align: 'right' });

        curY += 12;
        doc.setDrawColor(...borderLight);
        doc.setLineWidth(0.3);
        doc.line(margin, curY, pageW - margin, curY);

        // 2. Clean Employee Details Strip (Light Card with Subtle Border)
        curY += 3;
        doc.setFillColor(...headerFill);
        doc.setDrawColor(...borderLight);
        doc.setLineWidth(0.2);
        doc.roundedRect(margin, curY, contentW, 14, 1.5, 1.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...textDark);
        doc.text(`${calc.empName}`, margin + 3.5, curY + 5.2);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(...textMuted);
        doc.text(
            `Emp ID: ${calc.empId}   |   Dept: ${emp?.department || '-'}   |   Designation: ${calc.designation || '-'}`,
            margin + 3.5,
            curY + 10.5
        );

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(...textDark);
        const rightMetaTop = slipType === 'Overtime'
            ? `Total OT Hours: ${calc.totalOtAll.toFixed(2)} Hrs`
            : `Fixed Salary: ${cur} ${calc.fixedSalary.toLocaleString('en-IN')}   |   Per Day: ${cur} ${calc.perDayAmount.toFixed(2)}`;
        const rightMetaBottom = slipType === 'Overtime'
            ? `Standard Shift: ${calc.standardHours} Hrs/Day`
            : `Payable Days: ${calc.totalPresentAll.toFixed(2)} / ${calc.daysInMonth} Days`;

        doc.text(rightMetaTop, pageW - margin - 3.5, curY + 5.2, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...textMuted);
        doc.text(rightMetaBottom, pageW - margin - 3.5, curY + 10.5, { align: 'right' });

        curY += 17;

        // 3. Financial Summary Section (Light, Clean Tables)
        const pfDeduction = Number(salary.salaryComponents?.pf) || 0;
        const esiDeduction = Number(salary.salaryComponents?.esi) || 0;
        const ptDeduction = calc.ptAmount;
        const advanceDeduction = calc.advanceAmount;
        const totalDeductions = pfDeduction + esiDeduction + ptDeduction + advanceDeduction;

        let displayNetPay = 0;

        if (slipType === 'Overtime') {
            displayNetPay = calc.totalOtPay;
            const baseOtHourlyRate = (calc.daysInMonth > 0 && calc.standardHours > 0)
                ? (calc.basicPay / calc.daysInMonth) / calc.standardHours
                : 0;

            const otRows: [string, string, string, string][] = [
                [
                    'Basic Salary Basis',
                    `${cur} ${calc.basicPay.toLocaleString('en-IN')}`,
                    'Base OT Rate / Hr',
                    `${cur} ${baseOtHourlyRate.toFixed(2)} / hr`
                ],
                [
                    'OT - Single (Absent Adj.)',
                    `${calc.singleOtHours.toFixed(2)} Hrs @ ${cur} ${calc.singleOtRate.toFixed(2)}/hr`,
                    'OT - Single Amount',
                    `${cur} ${calc.singleOtPay.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                ],
                [
                    `OT - ${calc.mainOTRateMultiplier}x (Regular OT)`,
                    `${calc.multOtHours.toFixed(2)} Hrs @ ${cur} ${calc.multOtRate.toFixed(2)}/hr`,
                    `OT - ${calc.mainOTRateMultiplier}x Amount`,
                    `${cur} ${calc.multOtPay.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                ],
                [
                    'Total Overtime Hours',
                    `${calc.totalOtAll.toFixed(2)} Hrs`,
                    'Total Overtime Pay',
                    `${cur} ${calc.totalOtPay.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                ]
            ];

            autoTable(doc, {
                startY: curY,
                margin: { left: margin, right: margin },
                head: [['Overtime Component', 'Hours & Rate Details', 'Pay Component', 'Amount']],
                body: otRows,
                theme: 'grid',
                headStyles: {
                    fillColor: headerFill,
                    textColor: textDark,
                    fontStyle: 'bold',
                    fontSize: 7.5,
                    lineColor: borderLight,
                    lineWidth: 0.2
                },
                styles: {
                    fontSize: 7.2,
                    cellPadding: 1.6,
                    valign: 'middle',
                    textColor: textDark,
                    lineColor: borderLight,
                    lineWidth: 0.15
                },
                columnStyles: {
                    0: { fontStyle: 'bold', cellWidth: contentW * 0.26 },
                    1: { halign: 'left', cellWidth: contentW * 0.30 },
                    2: { fontStyle: 'bold', cellWidth: contentW * 0.24 },
                    3: { halign: 'right', fontStyle: 'bold', cellWidth: contentW * 0.20 },
                },
                didParseCell: (data) => {
                    if (data.row.index === otRows.length - 1) {
                        data.cell.styles.fillColor = headerFill;
                        data.cell.styles.fontStyle = 'bold';
                    }
                }
            });
        } else {
            const earnedSalary = calc.salaryEarned;
            const includeOt = slipType === 'Combined' && isOT;
            const totalEarnings = earnedSalary + calc.incrementAmount + (includeOt ? calc.totalOtPay : 0);
            displayNetPay = Math.round(totalEarnings - totalDeductions);

            const earningsRows: [string, string, string, string][] = [
                [
                    'Basic Salary (Master)',
                    `${cur} ${calc.basicPay.toLocaleString('en-IN')}`,
                    'Provident Fund (PF)',
                    pfDeduction > 0 ? `${cur} ${pfDeduction.toLocaleString('en-IN')}` : '-'
                ],
                [
                    'DA / Special Allowance',
                    calc.da > 0 ? `${cur} ${calc.da.toLocaleString('en-IN')}` : '-',
                    'ESI',
                    esiDeduction > 0 ? `${cur} ${esiDeduction.toLocaleString('en-IN')}` : '-'
                ],
                [
                    'HRA',
                    calc.hra > 0 ? `${cur} ${calc.hra.toLocaleString('en-IN')}` : '-',
                    'Professional Tax (PT)',
                    ptDeduction > 0 ? `${cur} ${ptDeduction.toLocaleString('en-IN')}` : '-'
                ],
                [
                    'Conveyance',
                    calc.conv > 0 ? `${cur} ${calc.conv.toLocaleString('en-IN')}` : '-',
                    'Advance / Other',
                    advanceDeduction > 0 ? `${cur} ${advanceDeduction.toLocaleString('en-IN')}` : '-'
                ],
                [
                    `Earned Salary (${calc.totalPresentAll.toFixed(2)} Days)`,
                    `${cur} ${earnedSalary.toLocaleString('en-IN')}`,
                    '',
                    ''
                ]
            ];

            if (includeOt) {
                if (calc.singleOtHours > 0) {
                    earningsRows.push([
                        `OT - Single (${calc.singleOtHours.toFixed(2)} Hrs @ ${calc.singleOtRate.toFixed(2)})`,
                        `${cur} ${calc.singleOtPay.toLocaleString('en-IN')}`,
                        '',
                        ''
                    ]);
                }
                if (calc.multOtHours > 0) {
                    earningsRows.push([
                        `OT - ${calc.mainOTRateMultiplier}x (${calc.multOtHours.toFixed(2)} Hrs @ ${calc.multOtRate.toFixed(2)})`,
                        `${cur} ${calc.multOtPay.toLocaleString('en-IN')}`,
                        '',
                        ''
                    ]);
                }
                if (calc.singleOtHours === 0 && calc.multOtHours === 0) {
                    earningsRows.push(['Overtime Pay', '-', '', '']);
                }
            }

            earningsRows.push([
                'Total Earnings',
                `${cur} ${totalEarnings.toLocaleString('en-IN')}`,
                'Total Deductions',
                `${cur} ${totalDeductions.toLocaleString('en-IN')}`
            ]);

            autoTable(doc, {
                startY: curY,
                margin: { left: margin, right: margin },
                head: [['Earnings & Structure', 'Amount', 'Deductions', 'Amount']],
                body: earningsRows,
                theme: 'grid',
                headStyles: {
                    fillColor: headerFill,
                    textColor: textDark,
                    fontStyle: 'bold',
                    fontSize: 7.5,
                    lineColor: borderLight,
                    lineWidth: 0.2
                },
                styles: {
                    fontSize: 7,
                    cellPadding: 1.4,
                    valign: 'middle',
                    textColor: textDark,
                    lineColor: borderLight,
                    lineWidth: 0.15
                },
                columnStyles: {
                    0: { fontStyle: 'bold', cellWidth: contentW * 0.34 },
                    1: { halign: 'right', cellWidth: contentW * 0.18 },
                    2: { fontStyle: 'bold', cellWidth: contentW * 0.30 },
                    3: { halign: 'right', cellWidth: contentW * 0.18 },
                },
                didParseCell: (data) => {
                    if (data.row.index === earningsRows.length - 1) {
                        data.cell.styles.fontStyle = 'bold';
                        data.cell.styles.fillColor = headerFill;
                    }
                }
            });
        }

        // 4. Net Payable Box (Clean Light Box with Crisp Border)
        const netY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 3 : curY;
        doc.setFillColor(...headerFill);
        doc.setDrawColor(...borderLight);
        doc.setLineWidth(0.25);
        doc.roundedRect(margin, netY, contentW, 8, 1.2, 1.2, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...textDark);
        const netLabel = slipType === 'Overtime' ? 'TOTAL OVERTIME PAYABLE:' : 'NET SALARY PAYABLE:';
        doc.text(netLabel, margin + 3.5, netY + 5.3);
        doc.text(
            `${cur} ${displayNetPay.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
            pageW - margin - 3.5,
            netY + 5.3,
            { align: 'right' }
        );

        // 5. Compact Dual-Column Daily Attendance Table (Days 1-15 Left | Days 16-31 Right, Light Header)
        const attRows: any[][] = [];
        for (let i = 1; i <= 15; i++) {
            const leftDay = calc.dayDetailsMap.get(i);
            const rightDay = calc.dayDetailsMap.get(i + 15);

            if (showOTColumn) {
                attRows.push([
                    leftDay ? String(leftDay.day) : '',
                    leftDay ? leftDay.inTime : '',
                    leftDay ? leftDay.outTime : '',
                    leftDay ? leftDay.presentAbsent : '',
                    leftDay ? leftDay.otHours : '',
                    rightDay ? String(rightDay.day) : '',
                    rightDay ? rightDay.inTime : '',
                    rightDay ? rightDay.outTime : '',
                    rightDay ? rightDay.presentAbsent : '',
                    rightDay ? rightDay.otHours : '',
                ]);
            } else {
                attRows.push([
                    leftDay ? String(leftDay.day) : '',
                    leftDay ? leftDay.inTime : '',
                    leftDay ? leftDay.outTime : '',
                    leftDay ? leftDay.presentAbsent : '',
                    rightDay ? String(rightDay.day) : '',
                    rightDay ? rightDay.inTime : '',
                    rightDay ? rightDay.outTime : '',
                    rightDay ? rightDay.presentAbsent : '',
                ]);
            }
        }

        if (calc.daysInMonth >= 31) {
            const day31 = calc.dayDetailsMap.get(31);
            if (showOTColumn) {
                attRows.push([
                    '', '', '', '-', '',
                    '31',
                    day31 ? day31.inTime : '',
                    day31 ? day31.outTime : '',
                    day31 ? day31.presentAbsent : '',
                    day31 ? day31.otHours : '',
                ]);
            } else {
                attRows.push([
                    '', '', '', '-',
                    '31',
                    day31 ? day31.inTime : '',
                    day31 ? day31.outTime : '',
                    day31 ? day31.presentAbsent : '',
                ]);
            }
        }

        // Totals row at bottom of attendance grid
        if (showOTColumn) {
            attRows.push([
                { content: 'Total Days & OT Hours', colSpan: 8, styles: { fontStyle: 'bold', halign: 'right', fillColor: headerFill } },
                { content: calc.totalPresentAll.toFixed(2), styles: { fontStyle: 'bold', halign: 'right', fillColor: headerFill } },
                { content: calc.totalOtAll > 0 ? calc.totalOtAll.toFixed(2) : '-', styles: { fontStyle: 'bold', halign: 'right', fillColor: headerFill } },
            ]);
        } else {
            attRows.push([
                { content: 'Total Payable Days', colSpan: 7, styles: { fontStyle: 'bold', halign: 'right', fillColor: headerFill } },
                { content: calc.totalPresentAll.toFixed(2), styles: { fontStyle: 'bold', halign: 'right', fillColor: headerFill } },
            ]);
        }

        const attHead = showOTColumn
            ? [['Date', 'In', 'Out', 'Days', 'OT', 'Date', 'In', 'Out', 'Days', 'OT']]
            : [['Date', 'In', 'Out', 'Days', 'Date', 'In', 'Out', 'Days']];

        autoTable(doc, {
            startY: netY + 11,
            margin: { left: margin, right: margin },
            head: attHead,
            body: attRows,
            theme: 'grid',
            styles: {
                fontSize: 6.8,
                cellPadding: 1.1,
                halign: 'center',
                valign: 'middle',
                textColor: textDark,
                lineColor: borderLight,
                lineWidth: 0.12
            },
            headStyles: {
                fillColor: headerFill,
                textColor: textDark,
                fontStyle: 'bold',
                fontSize: 7,
                cellPadding: 1.3,
                lineColor: borderLight,
                lineWidth: 0.2
            },
        });

        const finalY = (doc as any).lastAutoTable?.finalY || pageH - 18;
        if (finalY + 16 < pageH) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.2);
            doc.setTextColor(...textMuted);
            doc.text('Accountant Signature', margin + 15, finalY + 12, { align: 'center' });
            doc.text('Approver Signature', pageW / 2, finalY + 12, { align: 'center' });
            doc.text('Employee Signature', pageW - margin - 15, finalY + 12, { align: 'center' });
        }

        const filePrefix = slipType === 'Combined' ? 'Salary_OT_Slip' : slipType === 'Overtime' ? 'OT_Statement' : 'SalarySlip';
        doc.save(`${filePrefix}_${calc.empName || 'Employee'}_${salary.month}_${salary.year}.pdf`);
    };

    const handleDeleteSavedSalary = async (id: string) => {
        if (!confirm("Are you sure you want to delete this salary record?")) return;
        try {
            const token = getSessionAuthFlag();
            await axios.delete(`${API_BASE_URL}/api/hr/salary/${id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setSavedSalaries(prev => prev.filter(s => s._id !== id));
            alert("Salary record deleted.");
        } catch (error) {
            console.error("Error deleting salary:", error);
            alert("Failed to delete salary record.");
        }
    };

    // Quick single employee generation
    const handleGenerateSingle = async (row: EnrichedEmployeeRow) => {
        // Strict Mode Check
        if (!row.validationStatus?.isFullyValidated) {
            alert(
                `Strict Mode: ${row.employee.name} has ${row.validationStatus?.pendingDays || 'some'} unvalidated days in ${month} ${year}. In accordance with your HR policy, all working days must be validated before salary can be generated.`
            );
            setValidationModalEmployeeId(row.employee._id);
            setIsValidationModalOpen(true);
            return;
        }

        try {
            const token = getSessionAuthFlag();
            const payload = {
                employeeId: row.employee._id,
                month,
                year,
                presentDays: row.payableDays,
                totalDutyHours: row.totalDutyHours,
                totalOtHours: row.totalOtHours,
                otRatePH: row.baseHourlyRate,
                grossPay: row.grossPay,
                otPay: row.otPay,
                netPay: row.netPay,
                dailyLogs: row.calendarData,
                leavesConsumed: {
                    casualLeave: row.casualLeaveConsumed,
                    sickLeave: row.sickLeaveConsumed,
                    compOff: row.compOffConsumed
                },
                compOffAccrued: row.compOffAccrued,
                salaryComponents: {
                    pf: row.pfDeduction,
                    esi: row.esiDeduction,
                    professionalTax: row.professionalTax
                },
                employerContributions: {
                    pf: row.employerPF,
                    esi: row.employerESI
                }
            };

            if (row.existingSalaryId) {
                await axios.put(`${API_BASE_URL}/api/hr/salary/${row.existingSalaryId}`, payload, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                alert(`Salary updated for ${row.employee.name}!`);
            } else {
                await axios.post(`${API_BASE_URL}/api/hr/salary`, payload, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                alert(`Salary generated for ${row.employee.name}!`);
            }
            await fetchMonthData();
        } catch (error: any) {
            console.error("Error generating single salary:", error);
            alert(`Failed to save salary: ${error.response?.data?.message || error.message}`);
        }
    };

    // Computed Counts for Metric Cards
    const totalEmployeesCount = employees.length;
    const activeEmployeesCount = employees.filter(e => e.status === 'Active' || e.isActive).length;
    const generatedCount = calculatedRows.filter(r => r.hasGenerated).length;
    const pendingCount = calculatedRows.filter(r => !r.hasGenerated).length;

    // Render full-page dedicated Salary Review & Edit screen if an employee is selected
    if (selectedEmployeeForSalaryEdit) {
        return (
            <div className="animate-in fade-in duration-200">
                <EditSalaryPageView
                    row={selectedEmployeeForSalaryEdit}
                    month={month}
                    year={year}
                    employees={employees}
                    onBack={() => setSelectedEmployeeForSalaryEdit(null)}
                    onSuccess={() => {
                        setSelectedEmployeeForSalaryEdit(null);
                        fetchMonthData();
                    }}
                />
            </div>
        );
    }

    return (
        <div className="animate-in duration-300 fade-in space-y-6">
            
            {/* Top Bar: Tabs & Period Selector */}
            <div className="bg-white border border-slate-200 dark:bg-slate-800 dark:border-slate-700 p-4 rounded-2xl shadow-sm flex flex-col xl:flex-row justify-between items-center gap-4 relative z-20">
                <div className="flex gap-2 w-full xl:w-auto">
                    <button 
                        onClick={() => setActiveMainTab('validation')}
                        className={`px-4 py-2 text-sm font-semibold rounded-xl transition-all flex items-center gap-2 flex-1 xl:flex-none ${
                            activeMainTab === 'validation' || activeMainTab === 'calculation'
                                ? 'bg-blue-600 text-white shadow-md' 
                                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                    >
                        <CheckSquare size={16} /> Attendance Validation
                    </button>
                    <button 
                        onClick={() => setActiveMainTab('saved')}
                        className={`px-4 py-2 text-sm font-semibold rounded-xl transition-all flex items-center gap-2 flex-1 xl:flex-none ${
                            activeMainTab === 'saved' 
                                ? 'bg-blue-600 text-white shadow-md' 
                                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                    >
                        <FileSpreadsheet size={16} /> Saved Salaries ({savedSalaries.length})
                    </button>
                </div>
                
                <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto justify-end">
                    {/* Period Selector */}
                    <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                        <Calendar size={15} className="text-blue-500" />
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase">Period:</span>
                        <select
                            className="bg-transparent font-bold text-sm text-slate-800 dark:text-white outline-none cursor-pointer"
                            value={month}
                            onChange={(e) => setMonth(e.target.value)}
                        >
                            {months.map(m => (
                                <option key={m} value={m} className="dark:bg-slate-900">{m}</option>
                            ))}
                        </select>
                        <select
                            className="bg-transparent font-bold text-sm text-slate-800 dark:text-white outline-none cursor-pointer"
                            value={year}
                            onChange={(e) => setYear(Number(e.target.value))}
                        >
                            {Array.from({ length: new Date().getFullYear() - 2023 + 2 }, (_, i) => 2023 + i).map(y => (
                                <option key={y} value={y} className="dark:bg-slate-900">{y}</option>
                            ))}
                        </select>
                    </div>

                    {/* Toggle Dashboard Button */}
                    <button
                        type="button"
                        onClick={() => setShowDashboard(prev => !prev)}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all ${
                            showDashboard
                                ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-900/30 dark:border-blue-700 dark:text-blue-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                        title={showDashboard ? "Hide Metrics Dashboard" : "Show Metrics Dashboard"}
                    >
                        {showDashboard ? <EyeOff size={14} /> : <Eye size={14} />}
                        <span>{showDashboard ? "Hide Dashboard" : "Show Dashboard"}</span>
                    </button>

                    <button
                        onClick={fetchMonthData}
                        disabled={loading}
                        className="p-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                        title="Refresh data"
                    >
                        <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
                    </button>
                </div>
            </div>

            {/* Quick Metrics Bar (Hidden by default, toggled via Show/Hide Dashboard) */}
            {showDashboard && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center gap-3 shadow-sm">
                        <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                            <Users size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Total Employees</div>
                            <div className="text-lg font-bold text-slate-800 dark:text-white">{totalEmployeesCount}</div>
                        </div>
                    </div>

                    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center gap-3 shadow-sm">
                        <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
                            <CheckCircle size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Active Employees</div>
                            <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{activeEmployeesCount}</div>
                        </div>
                    </div>

                    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center gap-3 shadow-sm">
                        <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold">
                            <FileText size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Salaries Generated</div>
                            <div className="text-lg font-bold text-indigo-700 dark:text-indigo-300">{generatedCount}</div>
                        </div>
                    </div>

                    <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center gap-3 shadow-sm">
                        <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold">
                            <Clock size={20} />
                        </div>
                        <div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Pending Generation</div>
                            <div className="text-lg font-bold text-amber-700 dark:text-amber-300">{pendingCount}</div>
                        </div>
                    </div>
                </div>
            )}

            {/* TAB 1: ATTENDANCE VALIDATION */}
            {activeMainTab === 'validation' && (
                <AttendanceValidationTab
                    initialMonth={month}
                    initialYear={year}
                    onViewSavedSalaries={() => setActiveMainTab('saved')}
                    onSalaryGenerated={() => fetchMonthData()}
                    onOpenBulkGenerate={handleOpenBulkModalFromValidation}
                    onNavigateToSalaryCalculation={(empId?: string) => {
                        if (empId) {
                            const target = calculatedRows.find(r => r.employee._id === empId);
                            if (target) {
                                setSelectedEmployeeForSalaryEdit(target);
                                return;
                            }
                        }
                        setActiveMainTab('calculation');
                    }}
                />
            )}

            {/* TAB 2: COMPLETE SALARY CALCULATION PAGE (Opened from Monthwise Attendance Validation) */}
            {activeMainTab === 'calculation' && (
                <div className="bg-white border border-slate-200 dark:bg-slate-800 dark:border-slate-700 rounded-2xl shadow-sm p-4 sm:p-5 space-y-4 animate-in fade-in duration-200">
                    {/* Header Controls with Back Button & Search Bar */}
                    <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-slate-200 dark:border-slate-700 pb-4">
                        <div className="flex flex-wrap items-center gap-3">
                            <button
                                type="button"
                                onClick={() => setActiveMainTab('validation')}
                                className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1.5 transition-colors shadow-sm"
                            >
                                <ChevronLeft size={16} /> Back to Attendance Validation
                            </button>
                            <div>
                                <h3 className="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2">
                                    <Calculator size={18} className="text-blue-600" />
                                    Monthwise Salary Calculation & Generation — {month} {year}
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                    Review master salary, live per-day rates, OT rates, and attendance before generating.
                                </p>
                            </div>
                        </div>

                        {/* Top Action Ribbon: Search + Bulk Actions */}
                        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end">
                            {/* Top Search Input */}
                            <div className="relative flex-1 sm:flex-none min-w-[220px]">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                                <input
                                    type="text"
                                    placeholder="Search employee, dept..."
                                    value={genSearchTerm}
                                    onChange={(e) => setGenSearchTerm(e.target.value)}
                                    className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all shadow-inner"
                                />
                                {genSearchTerm && (
                                    <button
                                        onClick={() => setGenSearchTerm('')}
                                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>

                            <button
                                type="button"
                                onClick={handleSelectAllActivePending}
                                className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors shadow-sm"
                            >
                                Select Pending ({pendingCount})
                            </button>

                            {/* MAIN BULK GENERATE BUTTON */}
                            <button
                                type="button"
                                onClick={handleTriggerBulkGenerate}
                                disabled={selectedEmployeeIds.length === 0}
                                className={`px-4 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md transition-all ${
                                    selectedEmployeeIds.length > 0
                                        ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer active:scale-95'
                                        : 'bg-slate-200 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed shadow-none'
                                }`}
                            >
                                <Zap size={14} className="fill-current" />
                                Save & Generate Selected ({selectedEmployeeIds.length})
                            </button>
                        </div>
                    </div>

                    {/* Filter Ribbon */}
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                                Showing {filteredGeneratorRows.length} of {calculatedRows.length} employees
                            </span>
                            {selectedEmployeeIds.length > 0 && (
                                <span className="px-2.5 py-0.5 rounded-full font-bold bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                    {selectedEmployeeIds.length} Selected
                                </span>
                            )}
                            {isAnyGenFilterActive && (
                                <button
                                    onClick={handleResetGenFilters}
                                    className="text-red-600 hover:text-red-700 dark:text-red-400 font-medium flex items-center gap-1 hover:underline ml-2"
                                >
                                    <X size={13} /> Reset Filters
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Table / Cards View */}
                    {loading ? (
                        <div className="py-20 text-center">
                            <LoadingSpinner />
                            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Computing monthly employee working days and overtime...</p>
                        </div>
                    ) : filteredGeneratorRows.length === 0 ? (
                        <div className="py-16 text-center text-slate-500 dark:text-slate-400">
                            <p className="font-semibold text-base">No employees found matching the active filters or search.</p>
                            <p className="text-xs mt-1">Try clearing the search term or column filters.</p>
                            <button
                                onClick={handleResetGenFilters}
                                className="mt-3 px-4 py-1.5 bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300 rounded-lg text-xs font-semibold hover:bg-blue-100 transition-colors"
                            >
                                Clear All Filters
                            </button>
                        </div>
                    ) : (
                        <>
                            {/* 1. DESKTOP VIEW: Clean flat table, non-scrollable container */}
                            <div className="hidden md:block rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-x-auto">
                                <table className="w-full text-left text-xs border-collapse">
                                    <thead className="bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 uppercase text-[11px] font-semibold border-b border-slate-200 dark:border-slate-700">
                                        <tr>
                                            {/* Master Checkbox */}
                                            <th className="px-3.5 py-3 w-10 text-center">
                                                <input
                                                    type="checkbox"
                                                    checked={isAllVisibleSelected}
                                                    onChange={handleToggleSelectAllVisible}
                                                    className="w-4 h-4 rounded text-blue-600 border-slate-300 dark:border-slate-600 focus:ring-0 cursor-pointer"
                                                    title="Select all visible"
                                                />
                                            </th>

                                            {/* Employee Standard Display */}
                                            <th className="px-3.5 py-3 min-w-[170px]">
                                                <ExcelColumnFilter
                                                    title="Employee"
                                                    columnKey="employee"
                                                    data={calculatedRows}
                                                    getValue={(r) => `${r.employee.name} (${r.employee.employeeId})`}
                                                    selectedValues={colFilterGenEmployee}
                                                    onFilterChange={setColFilterGenEmployee}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Employee Type */}
                                            <th className="px-3 py-3 min-w-[110px]">
                                                <ExcelColumnFilter
                                                    title="Type"
                                                    columnKey="employeeType"
                                                    data={calculatedRows}
                                                    getValue={(r) => r.employee.employeeType || 'Full-Time'}
                                                    selectedValues={colFilterGenType}
                                                    onFilterChange={setColFilterGenType}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Department */}
                                            <th className="px-3 py-3 min-w-[120px]">
                                                <ExcelColumnFilter
                                                    title="Department"
                                                    columnKey="department"
                                                    data={calculatedRows}
                                                    getValue={(r) => r.employee.department || '(Blanks)'}
                                                    selectedValues={colFilterGenDept}
                                                    onFilterChange={setColFilterGenDept}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Master Salary */}
                                            <th className="px-3 py-3 min-w-[125px]">
                                                <ExcelColumnFilter
                                                    title="Master Salary"
                                                    columnKey="masterSalary"
                                                    data={calculatedRows}
                                                    getValue={(r) => `₹ ${(r.baseGrossSalary || 0).toLocaleString('en-IN')}`}
                                                    selectedValues={colFilterGenMasterSalary}
                                                    onFilterChange={setColFilterGenMasterSalary}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Per Day Rate */}
                                            <th className="px-3 py-3 min-w-[125px]">
                                                <ExcelColumnFilter
                                                    title="Per Day Rate"
                                                    columnKey="perDaySalary"
                                                    data={calculatedRows}
                                                    getValue={(r) => `₹ ${r.perDaySalary || 0}`}
                                                    selectedValues={colFilterGenPerDaySalary}
                                                    onFilterChange={setColFilterGenPerDaySalary}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* OT Rate */}
                                            <th className="px-3 py-3 min-w-[110px]">
                                                <ExcelColumnFilter
                                                    title="OT Rate"
                                                    columnKey="otRate"
                                                    data={calculatedRows}
                                                    getValue={(r) => r.isOTApplicable ? `₹ ${r.otHourlyRate || 0}/hr` : 'N/A'}
                                                    selectedValues={colFilterGenOtRate}
                                                    onFilterChange={setColFilterGenOtRate}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Attendance & Days (Payable / Absent) */}
                                            <th className="px-3 py-3 min-w-[135px]">
                                                <ExcelColumnFilter
                                                    title="Present / Absent"
                                                    columnKey="workingDays"
                                                    data={calculatedRows}
                                                    getValue={(r) => `${r.payableDays} Days`}
                                                    selectedValues={colFilterGenDays}
                                                    onFilterChange={setColFilterGenDays}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* OT Hours & Pay */}
                                            <th className="px-3 py-3 min-w-[110px]">
                                                <ExcelColumnFilter
                                                    title="OT Applied"
                                                    columnKey="ot"
                                                    data={calculatedRows}
                                                    getValue={(r) => r.isOTApplicable ? 'Yes' : 'No'}
                                                    selectedValues={colFilterGenOT}
                                                    onFilterChange={setColFilterGenOT}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Net Pay */}
                                            <th className="px-3 py-3 min-w-[110px] text-right">
                                                <ExcelColumnFilter
                                                    title="Net Pay"
                                                    columnKey="netPay"
                                                    data={calculatedRows}
                                                    getValue={(r) => `₹ ${r.netPay.toLocaleString('en-IN')}`}
                                                    selectedValues={colFilterGenNet}
                                                    onFilterChange={setColFilterGenNet}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                    align="right"
                                                />
                                            </th>

                                            {/* Gen Status */}
                                            <th className="px-3 py-3 min-w-[100px]">
                                                <ExcelColumnFilter
                                                    title="Status"
                                                    columnKey="genStatus"
                                                    data={calculatedRows}
                                                    getValue={(r) => r.hasGenerated ? 'Generated' : 'Pending'}
                                                    selectedValues={colFilterGenGenStatus}
                                                    onFilterChange={setColFilterGenGenStatus}
                                                    sortConfig={genSortConfig}
                                                    onSortChange={setGenSortConfig}
                                                />
                                            </th>

                                            {/* Actions */}
                                            <th className="px-4 py-3 text-right min-w-[160px]">
                                                Actions
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                        {filteredGeneratorRows.map((row) => {
                                            const emp = row.employee;
                                            const isSelected = selectedEmployeeIds.includes(emp._id);

                                            return (
                                                <tr
                                                    key={emp._id}
                                                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                                                        isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                                                    }`}
                                                >
                                                    {/* Checkbox */}
                                                    <td className="px-3.5 py-3 text-center">
                                                        <input
                                                            type="checkbox"
                                                            checked={isSelected}
                                                            onChange={() => handleToggleSelectRow(emp._id)}
                                                            className="w-4 h-4 rounded text-blue-600 border-slate-300 dark:border-slate-600 focus:ring-0 cursor-pointer"
                                                        />
                                                    </td>

                                                    {/* Employee Name & Description Standard */}
                                                    <td className="px-3.5 py-3 font-medium text-slate-800 dark:text-slate-100">
                                                        <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                                                            {emp.name || 'N/A'}
                                                        </div>
                                                        <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1">
                                                            {emp.designation || 'Staff'} &bull; {emp.department || 'General'}
                                                        </div>
                                                    </td>

                                                    {/* Employee Type */}
                                                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                                                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-medium">
                                                            {emp.employeeType || 'Full-Time'}
                                                        </span>
                                                    </td>

                                                    {/* Department */}
                                                    <td className="px-3 py-3 text-slate-700 dark:text-slate-300 font-medium">
                                                        {emp.department || '-'}
                                                    </td>

                                                    {/* Master Salary */}
                                                    <td className="px-3 py-3 font-medium">
                                                        <div className="font-bold text-slate-800 dark:text-slate-200">
                                                            ₹ {(row.baseGrossSalary || 0).toLocaleString('en-IN')}
                                                        </div>
                                                        <div className="text-[10px] text-slate-400">
                                                            Basic: ₹ {((emp.salary?.basic || 0)).toLocaleString('en-IN')}
                                                        </div>
                                                    </td>

                                                    {/* Per Day Rate */}
                                                    <td className="px-3 py-3 font-medium">
                                                        <div className="font-mono font-bold text-blue-600 dark:text-blue-400">
                                                            ₹ {(row.perDaySalary || 0).toLocaleString('en-IN')}
                                                        </div>
                                                        <div className="text-[10px] text-slate-400">
                                                            {row.dailyDivisorBasis === 'WorkingDays' ? 'Working Days' : 'Month'} ({row.divisor || row.totalMonthDays}d)
                                                        </div>
                                                    </td>

                                                    {/* OT Rate */}
                                                    <td className="px-3 py-3">
                                                        {row.isOTApplicable ? (
                                                            <div>
                                                                <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                                                                    ₹ {row.otHourlyRate || 0}/hr
                                                                </span>
                                                                <span className="text-[10px] text-slate-400 ml-1">
                                                                    ({row.otMultiplier || 1}x)
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span className="text-slate-400 text-xs">N/A</span>
                                                        )}
                                                    </td>

                                                    {/* Present / Absent Days */}
                                                    <td className="px-3 py-3 font-medium">
                                                        <div className="flex flex-col gap-0.5">
                                                            <div className="font-bold text-slate-800 dark:text-slate-200">
                                                                {row.payableDays} <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">(Payable)</span>
                                                            </div>
                                                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                                                Worked: {row.workedDays}d &bull; Absent: <span className={row.actualAbsentDays > 0 ? "text-rose-500 font-bold" : ""}>{row.actualAbsentDays}d</span>
                                                            </div>
                                                        </div>
                                                    </td>

                                                    {/* OT Pay */}
                                                    <td className="px-3 py-3">
                                                        {row.isOTApplicable && row.totalOtHours > 0 ? (
                                                            <div className="flex flex-col gap-0.5">
                                                                <span className="font-mono font-bold text-purple-700 dark:text-purple-300">
                                                                    ₹ {(row.otPay || 0).toLocaleString('en-IN')}
                                                                </span>
                                                                <span className="text-[10px] text-purple-600 dark:text-purple-400 font-mono font-semibold">
                                                                    +{row.totalOtHours}h OT
                                                                </span>
                                                            </div>
                                                        ) : (
                                                            <span className="text-slate-400 text-xs">-</span>
                                                        )}
                                                    </td>

                                                    {/* Net Pay */}
                                                    <td className="px-3 py-3 text-right font-mono font-bold text-slate-900 dark:text-emerald-400">
                                                        ₹ {row.netPay.toLocaleString('en-IN')}
                                                    </td>

                                                    {/* Status */}
                                                    <td className="px-3 py-3">
                                                        {row.hasGenerated ? (
                                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-700 dark:bg-green-950/50 dark:text-green-300 flex items-center gap-1 w-fit">
                                                                <Check size={11} /> Generated
                                                            </span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 w-fit">
                                                                Pending
                                                            </span>
                                                        )}
                                                    </td>

                                                    {/* Row Actions */}
                                                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                                                        <button
                                                            type="button"
                                                            onClick={() => setDailyLogsModalEmployee(emp)}
                                                            className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded transition-colors"
                                                            title="Inspect raw daily attendance logs"
                                                        >
                                                            Logs
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setSelectedEmployeeForSalaryEdit(row)}
                                                            className="px-2.5 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl transition-all shadow-sm inline-flex items-center gap-1 active:scale-95 cursor-pointer"
                                                            title="Open dedicated full-page review & edit screen"
                                                        >
                                                            <Sparkles size={12} />
                                                            {row.hasGenerated ? "Review & Update" : "Review & Generate"}
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* 2. MOBILE CARD VIEW (< md): Responsive card list, no side scroll */}
                            <div className="block md:hidden space-y-3">
                                {filteredGeneratorRows.map((row) => {
                                    const emp = row.employee;
                                    const isSelected = selectedEmployeeIds.includes(emp._id);

                                    return (
                                        <div
                                            key={emp._id}
                                            className={`p-4 rounded-2xl border transition-all ${
                                                isSelected
                                                    ? 'border-blue-400 bg-blue-50/30 dark:bg-blue-950/20 dark:border-blue-700'
                                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm'
                                            }`}
                                        >
                                            {/* Card Top: Checkbox, Name, Status */}
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="flex items-start gap-2.5">
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        onChange={() => handleToggleSelectRow(emp._id)}
                                                        className="w-4 h-4 mt-0.5 rounded text-blue-600 border-slate-300 dark:border-slate-600 focus:ring-0 cursor-pointer"
                                                    />
                                                    <div>
                                                        <div className="font-bold text-sm text-slate-900 dark:text-white">
                                                            {emp.name || 'N/A'}
                                                        </div>
                                                        <div className="text-xs text-slate-500 italic mt-0.5">
                                                            {emp.designation || 'Staff'} &bull; {emp.department || 'General'}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col items-end gap-1">
                                                    {row.hasGenerated ? (
                                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-700 dark:bg-green-950/50 dark:text-green-300 flex items-center gap-1">
                                                            <Check size={10} /> Generated
                                                        </span>
                                                    ) : (
                                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                                                            Pending
                                                        </span>
                                                    )}
                                                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-400">
                                                        {emp.employeeType || 'Full-Time'}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Key Metrics Grid */}
                                            <div className="grid grid-cols-2 gap-2 mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60 text-xs">
                                                <div>
                                                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Master Salary</span>
                                                    <span className="font-bold text-slate-800 dark:text-slate-200">
                                                        ₹ {(row.baseGrossSalary || 0).toLocaleString('en-IN')}
                                                    </span>
                                                    <span className="text-[10px] text-slate-400 block">
                                                        Basic: ₹ {(emp.salary?.basic || 0).toLocaleString('en-IN')}
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Per Day Rate</span>
                                                    <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                                                        ₹ {(row.perDaySalary || 0).toLocaleString('en-IN')} / day
                                                    </span>
                                                    <span className="text-[10px] text-slate-400 block">
                                                        {row.dailyDivisorBasis === 'WorkingDays' ? 'Working Days' : 'Month'} ({row.divisor || row.totalMonthDays}d)
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Present / Absent</span>
                                                    <span className="font-bold text-slate-800 dark:text-slate-200">
                                                        {row.payableDays}d <span className="text-emerald-600 font-normal">Payable</span>
                                                    </span>
                                                    <span className="text-[10px] text-slate-500 block">
                                                        Worked: {row.workedDays}d &bull; Absent: {row.actualAbsentDays}d
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Overtime Rate & Pay</span>
                                                    {row.isOTApplicable ? (
                                                        <>
                                                            <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                                                                ₹ {row.otHourlyRate || 0}/hr ({row.otMultiplier || 1}x)
                                                            </span>
                                                            <span className="text-[10px] text-purple-600 block">
                                                                +{row.totalOtHours}h (₹{row.otPay})
                                                            </span>
                                                        </>
                                                    ) : (
                                                        <span className="text-slate-400">N/A</span>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Net Pay Banner */}
                                            <div className="flex items-center justify-between mt-2.5 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40">
                                                <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                                                    Net Take-Home Pay:
                                                </span>
                                                <span className="font-mono font-extrabold text-sm text-emerald-700 dark:text-emerald-300">
                                                    ₹ {row.netPay.toLocaleString('en-IN')}
                                                </span>
                                            </div>

                                            {/* Card Action Buttons */}
                                            <div className="flex items-center justify-end gap-2 mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                                                <button
                                                    type="button"
                                                    onClick={() => setDailyLogsModalEmployee(emp)}
                                                    className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-800 dark:text-slate-300 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                                >
                                                    Daily Logs
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedEmployeeForSalaryEdit(row)}
                                                    className="px-3.5 py-1.5 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-sm flex items-center gap-1.5 active:scale-95 transition-all"
                                                >
                                                    <Sparkles size={13} />
                                                    {row.hasGenerated ? "Review & Update" : "Review & Generate"}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </div>
            )}

            {/* TAB 2: SAVED SALARIES */}
            {activeMainTab === 'saved' && (
                <div className="bg-white border border-slate-200 dark:bg-slate-800 dark:border-slate-700 rounded-2xl shadow-sm p-5 space-y-4">
                    {/* Header Controls */}
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <h3 className="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2">
                                <FileSpreadsheet size={18} className="text-blue-600" />
                                Saved Salaries for {month} {year}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                Total {savedSalaries.length} records saved in database. Download Excel or PDF slips anytime.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                            {/* Search box */}
                            <div className="relative w-full md:w-60">
                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                <input
                                    type="text"
                                    value={savedSearchTerm}
                                    onChange={(e) => setSavedSearchTerm(e.target.value)}
                                    placeholder="Search by name, ID, dept..."
                                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs outline-none focus:ring-2 focus:ring-blue-500 dark:text-white"
                                />
                            </div>

                            {/* EXPORT ALL-IN-ONE EXCEL (COMPANY FORMAT) */}
                            <button
                                type="button"
                                onClick={() => exportAllSalariesCompanyExcel(filteredSavedSalaries, employees, month, year, companyName || "")}
                                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-colors"
                                title="Export single Excel workbook containing each generated employee on their own sheet + Master summary"
                            >
                                <FileSpreadsheet size={14} /> All-in-One Excel
                            </button>

                            {/* EXPORT ALL SLIPS PDF (COMPANY FORMAT) */}
                            <button
                                type="button"
                                onClick={() => exportAllSalariesCompanyPDF(filteredSavedSalaries, employees, month, year, companyName || "")}
                                className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-colors"
                                title="Export all generated employee salary slips in company format into a single multi-page PDF"
                            >
                                <FileText size={14} /> All Slips PDF
                            </button>

                            {/* SALARY STATEMENT DROPDOWN (Only Salaries / Only OT / Total in Excel & PDF) */}
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setIsStatementDropdownOpen(prev => !prev)}
                                    className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md transition-colors cursor-pointer"
                                    title="Download Monthly Wage Overview Statement (Only Salaries / Only OT / Total) in Excel or PDF"
                                >
                                    <Download size={13} />
                                    <span>Salary Statement</span>
                                    <ChevronDown size={13} className={`transition-transform duration-150 ${isStatementDropdownOpen ? 'rotate-180' : ''}`} />
                                </button>

                                {isStatementDropdownOpen && (
                                    <>
                                        <div
                                            className="fixed inset-0 z-30"
                                            onClick={() => setIsStatementDropdownOpen(false)}
                                        />
                                        <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl z-40 p-2 space-y-1.5 animate-in fade-in zoom-in-95 duration-150">
                                            <div className="px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-slate-800">
                                                Monthly Wage Statement ({month} {year})
                                            </div>

                                            {/* 1. Only Salaries */}
                                            <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors">
                                                <div>
                                                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">Only Salaries</div>
                                                    <div className="text-[10px] text-slate-400">21-col wage sheet without OT</div>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsStatementDropdownOpen(false);
                                                            exportMonthlySalaryStatementExcel(filteredSavedSalaries, employees, month, year, companyName || "", 'salary');
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <FileSpreadsheet size={12} /> Excel
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsStatementDropdownOpen(false);
                                                            exportMonthlySalaryStatementPDF(filteredSavedSalaries, employees, month, year, companyName || "", 'salary');
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <FileText size={12} /> PDF
                                                    </button>
                                                </div>
                                            </div>

                                            {/* 2. Only OT */}
                                            <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors">
                                                <div>
                                                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">Only OT</div>
                                                    <div className="text-[10px] text-slate-400">Overtime hours, rates &amp; OT pay</div>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsStatementDropdownOpen(false);
                                                            exportMonthlySalaryStatementExcel(filteredSavedSalaries, employees, month, year, companyName || "", 'ot');
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <FileSpreadsheet size={12} /> Excel
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsStatementDropdownOpen(false);
                                                            exportMonthlySalaryStatementPDF(filteredSavedSalaries, employees, month, year, companyName || "", 'ot');
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <FileText size={12} /> PDF
                                                    </button>
                                                </div>
                                            </div>

                                            {/* 3. Total (Salary + OT) */}
                                            <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors border border-indigo-100 dark:border-indigo-900/50">
                                                <div>
                                                    <div className="text-xs font-bold text-indigo-900 dark:text-indigo-200">Total (Salary + OT)</div>
                                                    <div className="text-[10px] text-indigo-600/80 dark:text-indigo-400">Complete 21-col wage statement</div>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsStatementDropdownOpen(false);
                                                            exportMonthlySalaryStatementExcel(filteredSavedSalaries, employees, month, year, companyName || "", 'total');
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs cursor-pointer"
                                                    >
                                                        <FileSpreadsheet size={12} /> Excel
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsStatementDropdownOpen(false);
                                                            exportMonthlySalaryStatementPDF(filteredSavedSalaries, employees, month, year, companyName || "", 'total');
                                                        }}
                                                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-2xs cursor-pointer"
                                                    >
                                                        <FileText size={12} /> PDF
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>

                            {isAnySavedFilterActive && (
                                <button
                                    onClick={handleResetSavedFilters}
                                    className="text-xs text-red-600 hover:text-red-700 dark:text-red-400 font-medium flex items-center gap-1 hover:underline"
                                >
                                    <X size={13} /> Reset Filters
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Saved Table View */}
                    {loadingSaved ? (
                        <div className="py-20 text-center">
                            <LoadingSpinner />
                            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Loading saved salary records...</p>
                        </div>
                    ) : filteredSavedSalaries.length === 0 ? (
                        <div className="py-16 text-center text-slate-500 dark:text-slate-400 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                            <p className="font-semibold text-base">No saved salary records found.</p>
                            <p className="text-xs mt-1">Switch to the Salary Generator tab to calculate and save salaries for {month} {year}.</p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                            <table className="w-full text-left text-xs border-collapse">
                                <thead className="bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 uppercase text-[11px] font-semibold border-b border-slate-200 dark:border-slate-700">
                                    <tr>
                                        {/* Employee */}
                                        <th className="px-4 py-3 min-w-[180px]">
                                            <ExcelColumnFilter
                                                title="Employee"
                                                columnKey="employee"
                                                data={savedSalaries}
                                                getValue={(s) => {
                                                    const emp = typeof s.employee === 'string' ? employees.find(e => e._id === s.employee) : s.employee;
                                                    return emp ? `${emp.name} (${emp.employeeId})` : 'Unknown';
                                                }}
                                                selectedValues={colFilterSavedEmployee}
                                                onFilterChange={setColFilterSavedEmployee}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                            />
                                        </th>

                                        {/* Department */}
                                        <th className="px-3.5 py-3 min-w-[130px]">
                                            <ExcelColumnFilter
                                                title="Department"
                                                columnKey="department"
                                                data={savedSalaries}
                                                getValue={(s) => {
                                                    const emp = typeof s.employee === 'string' ? employees.find(e => e._id === s.employee) : s.employee;
                                                    return emp?.department || '(Blanks)';
                                                }}
                                                selectedValues={colFilterSavedDept}
                                                onFilterChange={setColFilterSavedDept}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                            />
                                        </th>

                                        {/* Designation */}
                                        <th className="px-3.5 py-3 min-w-[130px]">
                                            <ExcelColumnFilter
                                                title="Designation"
                                                columnKey="designation"
                                                data={savedSalaries}
                                                getValue={(s) => {
                                                    const emp = typeof s.employee === 'string' ? employees.find(e => e._id === s.employee) : s.employee;
                                                    return emp?.designation || '(Blanks)';
                                                }}
                                                selectedValues={colFilterSavedDesig}
                                                onFilterChange={setColFilterSavedDesig}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                            />
                                        </th>

                                        {/* Present Days */}
                                        <th className="px-3.5 py-3 min-w-[110px]">
                                            <ExcelColumnFilter
                                                title="Present Days"
                                                columnKey="presentDays"
                                                data={savedSalaries}
                                                getValue={(s) => `${s.presentDays} Days`}
                                                selectedValues={colFilterSavedDays}
                                                onFilterChange={setColFilterSavedDays}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                            />
                                        </th>

                                        {/* OT Applied */}
                                        <th className="px-3.5 py-3 min-w-[100px]">
                                            <ExcelColumnFilter
                                                title="OT Applied"
                                                columnKey="otApplied"
                                                data={savedSalaries}
                                                getValue={(s) => {
                                                    const emp = typeof s.employee === 'string' ? employees.find(e => e._id === s.employee) : s.employee;
                                                    return emp?.isOTApplicable ? 'Yes' : 'No';
                                                }}
                                                selectedValues={colFilterSavedOT}
                                                onFilterChange={setColFilterSavedOT}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                            />
                                        </th>

                                        {/* Basic / Gross */}
                                        <th className="px-3.5 py-3 min-w-[110px] text-right">
                                            <ExcelColumnFilter
                                                title="Gross Pay"
                                                columnKey="basicPay"
                                                data={savedSalaries}
                                                getValue={(s) => `₹ ${(s.grossSalary || 0).toLocaleString('en-IN')}`}
                                                selectedValues={colFilterSavedBasic}
                                                onFilterChange={setColFilterSavedBasic}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                                align="right"
                                            />
                                        </th>

                                        {/* OT Pay */}
                                        <th className="px-3.5 py-3 min-w-[100px] text-right">
                                            <ExcelColumnFilter
                                                title="OT Pay"
                                                columnKey="otPay"
                                                data={savedSalaries}
                                                getValue={(s) => `₹ ${(s.overtime?.amount || 0).toLocaleString('en-IN')}`}
                                                selectedValues={colFilterSavedOTPay}
                                                onFilterChange={setColFilterSavedOTPay}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                                align="right"
                                            />
                                        </th>

                                        {/* Net Pay */}
                                        <th className="px-3.5 py-3 min-w-[110px] text-right">
                                            <ExcelColumnFilter
                                                title="Net Pay"
                                                columnKey="netPay"
                                                data={savedSalaries}
                                                getValue={(s) => `₹ ${(s.netSalary || 0).toLocaleString('en-IN')}`}
                                                selectedValues={colFilterSavedNet}
                                                onFilterChange={setColFilterSavedNet}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                                align="right"
                                            />
                                        </th>

                                        {/* Record Status */}
                                        <th className="px-3.5 py-3 min-w-[100px]">
                                            <ExcelColumnFilter
                                                title="Status"
                                                columnKey="recordStatus"
                                                data={savedSalaries}
                                                getValue={(s) => s.status || 'Draft'}
                                                selectedValues={colFilterSavedRecordStatus}
                                                onFilterChange={setColFilterSavedRecordStatus}
                                                sortConfig={savedSortConfig}
                                                onSortChange={setSavedSortConfig}
                                            />
                                        </th>

                                        {/* Actions */}
                                        <th className="px-4 py-3 text-right min-w-[180px]">
                                            Actions
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {filteredSavedSalaries.map(salary => {
                                        const empId = typeof salary.employee === 'string' ? salary.employee : salary.employee?._id;
                                        const fullEmp = employees.find(e => e._id === empId) || salary.employee || {};
                                        const isOT = Boolean(fullEmp.isOTApplicable);

                                        return (
                                            <tr key={salary._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                                                {/* Employee */}
                                                <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                                                    <div className="font-bold text-xs">{fullEmp.name || 'Unknown'}</div>
                                                    <div className="text-[11px] text-slate-500 font-mono">{fullEmp.employeeId || '-'}</div>
                                                </td>

                                                {/* Department */}
                                                <td className="px-3.5 py-3 text-slate-700 dark:text-slate-300">
                                                    {fullEmp.department || '-'}
                                                </td>

                                                {/* Designation */}
                                                <td className="px-3.5 py-3 text-slate-700 dark:text-slate-300">
                                                    {fullEmp.designation || '-'}
                                                </td>

                                                {/* Present Days */}
                                                <td className="px-3.5 py-3 font-semibold text-slate-700 dark:text-slate-300">
                                                    {salary.presentDays} Days
                                                </td>

                                                {/* OT Applied */}
                                                <td className="px-3.5 py-3">
                                                    {isOT ? (
                                                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                                                            Yes
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-400 text-xs">No</span>
                                                    )}
                                                </td>

                                                {/* Gross Pay */}
                                                <td className="px-3.5 py-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                                    ₹ {(salary.grossSalary || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                </td>

                                                {/* OT Pay */}
                                                <td className="px-3.5 py-3 text-right font-mono text-slate-700 dark:text-slate-300">
                                                    {isOT && (salary.overtime?.amount || 0) > 0 ? (
                                                        <span className="text-purple-700 dark:text-purple-300 font-semibold">
                                                            ₹ {(salary.overtime?.amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                        </span>
                                                    ) : (
                                                        '₹ 0'
                                                    )}
                                                </td>

                                                {/* Net Pay */}
                                                <td className="px-3.5 py-3 text-right font-mono font-bold text-slate-900 dark:text-emerald-400">
                                                    ₹ {(salary.netSalary || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                </td>

                                                {/* Status */}
                                                <td className="px-3.5 py-3">
                                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                                        salary.status === 'Paid'
                                                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                                            : 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                                                    }`}>
                                                        {salary.status || 'Draft'}
                                                    </span>
                                                </td>

                                                {/* Actions */}
                                                <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                                                    {/* Company Format Single Exports */}
                                                    <button
                                                        type="button"
                                                        onClick={() => exportSingleSalaryCompanyExcel(salary, fullEmp, month, year, companyName || "")}
                                                        className="px-1.5 py-0.5 hover:bg-emerald-50 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-400 font-bold text-[10px] rounded border border-emerald-300 dark:border-emerald-700"
                                                        title="Download Company Excel Statement"
                                                    >
                                                        XLS
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => exportSingleSalaryCompanyPDF(salary, fullEmp, month, year, companyName || "")}
                                                        className="px-1.5 py-0.5 hover:bg-red-50 dark:hover:bg-slate-700 text-red-600 dark:text-red-400 font-bold text-[10px] rounded border border-red-300 dark:border-red-700"
                                                        title="Download Company PDF Statement"
                                                    >
                                                        Slip
                                                    </button>

                                                    {/* Edit */}
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditingSalaryData(salary)}
                                                        className="px-2 py-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700 rounded transition-colors"
                                                    >
                                                        Edit
                                                    </button>

                                                    {/* PDF Slips */}
                                                    {isOT ? (
                                                        <div className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[10px] overflow-hidden">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDownloadSavedPDF(salary, 'Combined')}
                                                                className="px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-700 text-indigo-600 font-bold"
                                                                title="Combined PDF"
                                                            >
                                                                Comb
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDownloadSavedPDF(salary, 'Salary')}
                                                                className="px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-700 text-emerald-600 border-l border-slate-200 dark:border-slate-700 font-bold"
                                                                title="Salary Slip PDF"
                                                            >
                                                                Sal
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDownloadSavedPDF(salary, 'Overtime')}
                                                                className="px-1.5 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-700 text-purple-600 border-l border-slate-200 dark:border-slate-700 font-bold"
                                                                title="Overtime Statement PDF"
                                                            >
                                                                OT
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownloadSavedPDF(salary, 'Salary')}
                                                            className="px-2 py-1 text-[11px] font-semibold text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 dark:hover:bg-slate-700 rounded transition-colors"
                                                            title="Download Salary PDF"
                                                        >
                                                            PDF
                                                        </button>
                                                    )}

                                                    {/* Delete */}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteSavedSalary(salary._id)}
                                                        className="px-1.5 py-1 text-[11px] text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors"
                                                        title="Delete salary record"
                                                    >
                                                        <Trash2 size={13} className="inline" />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {/* BULK GENERATION CONFIRMATION & PROGRESS MODAL */}
            {isBulkModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-5">
                        <div className="flex items-center gap-3">
                            <div className="w-12 h-12 rounded-xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                                <Zap size={24} />
                            </div>
                            <div>
                                <h3 className="text-base font-bold text-slate-800 dark:text-white">
                                    Generate Whole Month Salaries
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                    Period: <span className="font-semibold text-slate-700 dark:text-slate-200">{month} {year}</span> &bull; {selectedEmployeeIds.length} employees selected
                                </p>
                            </div>
                        </div>

                        {!bulkGenerationResult ? (
                            <>
                                <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3 text-xs text-slate-600 dark:text-slate-300">
                                    <p>
                                        You are about to generate monthly salary slips for <strong>{selectedEmployeeIds.length} selected employees</strong> based on real-time attendance, overtime policies, and statutory deductions.
                                    </p>
                                    <label className="flex items-start gap-2 pt-2 border-t border-slate-200 dark:border-slate-700 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={overwriteExisting}
                                            onChange={(e) => setOverwriteExisting(e.target.checked)}
                                            className="w-4 h-4 rounded text-blue-600 border-slate-300 dark:border-slate-600 focus:ring-0 cursor-pointer mt-0.5"
                                        />
                                        <span>
                                            <strong className="text-slate-800 dark:text-white">Overwrite existing records:</strong> If checked, recalculates and updates salaries that were already saved for this month. If unchecked, skips existing records.
                                        </span>
                                    </label>
                                </div>

                                <div className="flex justify-end gap-2.5 pt-2">
                                    <button
                                        type="button"
                                        disabled={isGeneratingBulk}
                                        onClick={() => setIsBulkModalOpen(false)}
                                        className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isGeneratingBulk}
                                        onClick={handleConfirmBulkGenerate}
                                        className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md flex items-center gap-2 transition-colors disabled:opacity-50"
                                    >
                                        {isGeneratingBulk ? (
                                            <>
                                                <RefreshCw size={14} className="animate-spin" />
                                                Generating...
                                            </>
                                        ) : (
                                            <>
                                                <Zap size={14} /> Start Batch Generation
                                            </>
                                        )}
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="space-y-4">
                                <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 space-y-2">
                                    <div className="flex items-center gap-2 font-bold text-sm">
                                        <CheckCircle size={18} className="text-emerald-600" />
                                        Batch Generation Complete!
                                    </div>
                                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-emerald-200 dark:border-emerald-800">
                                        <div>Created: <strong className="text-sm font-bold">{bulkGenerationResult.createdCount}</strong></div>
                                        <div>Updated: <strong className="text-sm font-bold">{bulkGenerationResult.updatedCount}</strong></div>
                                        <div>Skipped: <strong className="text-sm font-bold">{bulkGenerationResult.skippedCount}</strong></div>
                                    </div>
                                </div>

                                <div className="flex justify-end gap-2">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsBulkModalOpen(false);
                                            setBulkGenerationResult(null);
                                        }}
                                        className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                                    >
                                        Close
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsBulkModalOpen(false);
                                            setBulkGenerationResult(null);
                                            setActiveMainTab('saved');
                                        }}
                                        className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md flex items-center gap-1.5 transition-colors"
                                    >
                                        <ArrowUpRight size={14} /> View in Saved Salaries
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* EDIT SALARY MODAL */}
            <EditSalaryModal 
                isOpen={!!editingSalaryData}
                onClose={() => setEditingSalaryData(null)}
                salary={editingSalaryData}
                employees={employees}
                onSuccess={() => {
                    setEditingSalaryData(null);
                    fetchMonthData();
                }}
            />

            {/* DAILY PUNCH OVERRIDES MODAL */}
            <DailyLogsModal
                isOpen={!!dailyLogsModalEmployee}
                onClose={() => setDailyLogsModalEmployee(null)}
                employee={dailyLogsModalEmployee}
                month={month}
                year={year}
                initialLogs={
                    dailyLogsModalEmployee 
                        ? (employeeOverrides[dailyLogsModalEmployee._id] || calculatedRows.find(r => r.employee._id === dailyLogsModalEmployee._id)?.calendarData || [])
                        : []
                }
                onSaveLogs={(empId, updatedLogs) => {
                    setEmployeeOverrides(prev => ({ ...prev, [empId]: updatedLogs }));
                }}
            />

            {/* MONTHLY ATTENDANCE VALIDATION MODAL */}
            <MonthlyAttendanceValidationModal
                isOpen={isValidationModalOpen}
                onClose={() => {
                    setIsValidationModalOpen(false);
                    setValidationModalEmployeeId(null);
                }}
                employeeId={validationModalEmployeeId}
                month={month}
                year={year}
                onSaved={() => {
                    fetchMonthData();
                }}
            />
        </div>
    );
}
