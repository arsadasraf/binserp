"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '@/src/utils/config';
import { UserCheck, Search, Clock, RotateCcw, CheckCircle } from 'lucide-react';
import LoadingSpinner from '@/src/components/LoadingSpinner';

export default function ManualAttendanceTab() {
    const [employees, setEmployees] = useState<any[]>([]);
    const [attendanceMap, setAttendanceMap] = useState<Record<string, any>>({});
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [actionLoading, setActionLoading] = useState<string | null>(null);
    const [currentTime, setCurrentTime] = useState(new Date());

    // Update current time and fetch fresh data every 10 seconds
    useEffect(() => {
        const interval = setInterval(() => {
            setCurrentTime(new Date());
            fetchData(false); // Fetch silently without setting loading=true
        }, 10000);
        return () => clearInterval(interval);
    }, []);

    const fetchData = async (showLoading = true) => {
        try {
            if (showLoading) setLoading(true);
            const token = getSessionAuthFlag();
            
            // Fetch active employees
            const empRes = axios.get(`${API_BASE_URL}/api/hr/employee?status=Active`, {
                headers: { Authorization: `Bearer ${token}` }
            });

            // Fetch attendance spanning from last 36 hours to today (supports active night/cross-midnight/extended shifts)
            const now = new Date();
            const pastDate = new Date(now.getTime() - 36 * 60 * 60 * 1000);
            const startDate = `${pastDate.getFullYear()}-${String(pastDate.getMonth() + 1).padStart(2, '0')}-${String(pastDate.getDate()).padStart(2, '0')}`;
            const endDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
            const attRes = axios.get(`${API_BASE_URL}/api/hr/attendance?startDate=${startDate}&endDate=${endDate}`, {
                headers: { Authorization: `Bearer ${token}` }
            });

            const [employeesResponse, attendanceResponse] = await Promise.all([empRes, attRes]);
            
            setEmployees(employeesResponse.data.employees || []);
            
            const attData = attendanceResponse.data.attendance || [];
            const attMap: Record<string, any> = {};
            
            const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

            // Map each employee to their current active or today's attendance record
            attData.forEach((att: any) => {
                const empId = att.employee?._id || att.employee;
                if (!empId) return;
                const empIdStr = empId.toString();

                const checkInTime = att.checkIn?.time ? new Date(att.checkIn.time) : (att.date ? new Date(att.date) : null);
                const isToday = checkInTime ? checkInTime >= todayStart : false;
                const isOpen = Boolean(att.checkIn?.time && !att.checkOut?.time);

                if (isOpen) {
                    // Open session (e.g. overnight night shift or punched in earlier today)
                    attMap[empIdStr] = att;
                } else if (isToday) {
                    // Today's completed session
                    if (!attMap[empIdStr] || !attMap[empIdStr].checkIn?.time) {
                        attMap[empIdStr] = att;
                    }
                }
            });
            setAttendanceMap(attMap);

        } catch (error) {
            console.error("Failed to load data:", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    const handleAttendance = async (employeeIdStr: string, employeeDbId: string, type: 'checkIn' | 'checkOut' | 'undoCheckIn' | 'undoCheckOut') => {
        try {
            setActionLoading(employeeDbId);
            const token = getSessionAuthFlag();
            const res = await axios.post(`${API_BASE_URL}/api/hr/attendance`, {
                employeeId: employeeIdStr, 
                type: type,
                forceCheckOut: true,
                location: 'Manual Gate Entry'
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });

            // Refresh data after action
            await fetchData(false);
        } catch (error: any) {
            console.error(`Failed to ${type}:`, error);
            alert(error.response?.data?.message || `Failed to record ${type}`);
        } finally {
            setActionLoading(null);
        }
    };

    const filteredEmployees = employees.filter(emp =>
        emp.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        emp.employeeId?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        emp.department?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const renderActionButtons = (emp: any) => {
        const att = attendanceMap[emp._id.toString()];
        const hasCheckIn = Boolean(att?.checkIn?.time);
        const hasCheckOut = Boolean(att?.checkOut?.time);

        if (!hasCheckIn) {
            // Not checked in at all
            return (
                <button
                    onClick={() => handleAttendance(emp.employeeId, emp._id, 'checkIn')}
                    disabled={actionLoading === emp._id}
                    className="flex items-center justify-center gap-1.5 w-full py-2 bg-green-50 text-green-700 hover:bg-green-100 hover:shadow-sm transition-all border border-green-200 rounded-lg text-sm font-bold"
                >
                    {actionLoading === emp._id ? <LoadingSpinner /> : <Clock size={16} />}
                    Check In
                </button>
            );
        }

        if (hasCheckIn && !hasCheckOut) {
            // Checked in, but not checked out -> Show Check Out (and Undo Check-In if within 5 minutes)
            const checkInTime = new Date(att.checkIn.time).getTime();
            const diffMins = (currentTime.getTime() - checkInTime) / 60000;

            if (diffMins <= 5) {
                return (
                    <div className="flex items-center gap-1.5 w-full">
                        <button
                            onClick={() => handleAttendance(emp.employeeId, emp._id, 'checkOut')}
                            disabled={actionLoading === emp._id}
                            className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-red-50 text-red-700 hover:bg-red-100 hover:shadow-sm transition-all border border-red-200 rounded-lg text-sm font-bold"
                        >
                            {actionLoading === emp._id ? <LoadingSpinner /> : <Clock size={16} />}
                            Check Out
                        </button>
                        <button
                            onClick={() => handleAttendance(emp.employeeId, emp._id, 'undoCheckIn')}
                            disabled={actionLoading === emp._id}
                            title="Undo Check-In"
                            className="p-2 bg-amber-50 text-amber-700 hover:bg-amber-100 hover:shadow-sm transition-all border border-amber-200 rounded-lg text-sm font-bold shrink-0"
                        >
                            <RotateCcw size={16} />
                        </button>
                    </div>
                );
            } else {
                return (
                    <button
                        onClick={() => handleAttendance(emp.employeeId, emp._id, 'checkOut')}
                        disabled={actionLoading === emp._id}
                        className="flex items-center justify-center gap-1.5 w-full py-2 bg-red-50 text-red-700 hover:bg-red-100 hover:shadow-sm transition-all border border-red-200 rounded-lg text-sm font-bold"
                    >
                        {actionLoading === emp._id ? <LoadingSpinner /> : <Clock size={16} />}
                        Check Out
                    </button>
                );
            }
        }

        if (hasCheckOut) {
            // Checked out
            const checkOutTime = new Date(att.checkOut.time).getTime();
            const diffMins = (currentTime.getTime() - checkOutTime) / 60000;

            if (diffMins <= 5) {
                // Within 5 minutes of checkOut -> Show Undo CheckOut alongside Completed badge
                return (
                    <div className="flex items-center gap-1.5 w-full">
                        <div className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-gray-100 text-gray-500 border border-gray-200 rounded-lg text-sm font-bold cursor-not-allowed">
                            <CheckCircle size={16} className="text-gray-400" />
                            Completed
                        </div>
                        <button
                            onClick={() => handleAttendance(emp.employeeId, emp._id, 'undoCheckOut')}
                            disabled={actionLoading === emp._id}
                            title="Undo Check-Out"
                            className="p-2 bg-amber-50 text-amber-700 hover:bg-amber-100 hover:shadow-sm transition-all border border-amber-200 rounded-lg text-sm font-bold shrink-0"
                        >
                            <RotateCcw size={16} />
                        </button>
                    </div>
                );
            } else {
                // Past 5 minutes -> Done for the day
                return (
                    <div className="flex items-center justify-center gap-1.5 w-full py-2 bg-gray-100 text-gray-500 border border-gray-200 rounded-lg text-sm font-bold cursor-not-allowed">
                        <CheckCircle size={16} className="text-gray-400" />
                        Completed
                    </div>
                );
            }
        }
    };

    return (
        <div className="bg-white dark:bg-slate-800 p-4 md:p-6 rounded-xl shadow-sm border border-gray-100 dark:border-slate-700 animate-in fade-in">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                <div>
                    <h2 className="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
                        <UserCheck className="text-blue-600" />
                        Manual Employee Attendance
                    </h2>
                    <p className="text-sm text-gray-500 mt-1">Actions are reversible within 5 minutes of punching.</p>
                </div>
                
                <div className="relative w-full md:w-80">
                    <Search className="absolute left-3 top-2.5 text-gray-400" size={18} />
                    <input
                        type="text"
                        placeholder="Search by name, ID..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full pl-10 pr-4 py-2 border border-gray-200 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-gray-50 dark:bg-slate-700 dark:text-white"
                    />
                </div>
            </div>

            <div className="border border-gray-200 dark:border-slate-700 rounded-xl overflow-hidden bg-gray-50 dark:bg-slate-900/50">
                {loading ? (
                    <div className="flex items-center justify-center p-12">
                        <LoadingSpinner />
                    </div>
                ) : filteredEmployees.length === 0 ? (
                    <div className="flex flex-col items-center justify-center p-12 text-gray-500 dark:text-gray-400">
                        <UserCheck size={32} className="mb-2 opacity-50" />
                        <p>No employees found.</p>
                    </div>
                ) : (
                    <ul className="divide-y divide-gray-200 dark:divide-slate-700 max-h-[600px] overflow-y-auto">
                        {filteredEmployees.map((emp) => (
                            <li key={emp._id} className="p-4 bg-white dark:bg-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800/80 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-4">
                                <div className="flex items-center gap-4">
                                    {emp.photo ? (
                                        <img src={emp.photo} alt={emp.name} className="w-12 h-12 rounded-full object-cover border-2 border-gray-100 dark:border-slate-700" />
                                    ) : (
                                        <div className="w-12 h-12 rounded-full bg-blue-100 dark:bg-slate-700 flex items-center justify-center border-2 border-gray-100 dark:border-slate-700 text-blue-600 dark:text-blue-400 font-bold text-lg">
                                            {emp.name?.charAt(0)?.toUpperCase()}
                                        </div>
                                    )}
                                    <div>
                                        <h4 className="font-bold text-gray-900 dark:text-gray-100">{emp.name}</h4>
                                        <div className="flex items-center gap-2 mt-0.5">
                                            <span className="text-xs text-gray-500 dark:text-gray-400 font-mono bg-gray-100 dark:bg-slate-700 px-1.5 py-0.5 rounded">{emp.employeeId}</span>
                                            <span className="text-xs font-medium text-gray-500 dark:text-gray-400">{emp.department || 'N/A'}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="flex items-center justify-between md:justify-end gap-6 md:w-auto w-full">
                                    {/* Display punch times if any */}
                                    <div className="flex flex-col text-right text-xs font-mono text-gray-500 dark:text-gray-400 min-w-[80px]">
                                        {attendanceMap[emp._id.toString()]?.checkIn?.time && (
                                            <div className="flex flex-col">
                                                <span className="text-green-600 dark:text-green-400">IN: {new Date(attendanceMap[emp._id.toString()].checkIn.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                {attendanceMap[emp._id.toString()]?.checkIn?.markedBy && <span className="text-[9px] text-gray-400 dark:text-gray-500 font-sans tracking-wide">by {attendanceMap[emp._id.toString()].checkIn.markedBy.name}</span>}
                                            </div>
                                        )}
                                        {attendanceMap[emp._id.toString()]?.checkOut?.time && (
                                            <div className="flex flex-col mt-1">
                                                <span className="text-red-600 dark:text-red-400">OUT: {new Date(attendanceMap[emp._id.toString()].checkOut.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                {attendanceMap[emp._id.toString()]?.checkOut?.markedBy && <span className="text-[9px] text-gray-400 dark:text-gray-500 font-sans tracking-wide">by {attendanceMap[emp._id.toString()].checkOut.markedBy.name}</span>}
                                            </div>
                                        )}
                                    </div>
                                    
                                    <div className="w-44 flex shrink-0">
                                        {renderActionButtons(emp)}
                                    </div>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
