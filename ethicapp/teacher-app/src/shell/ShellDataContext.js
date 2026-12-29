import { createContext } from 'react';
import { teacherApi } from '../api/teacherApi.js';
import { createShellDataSource } from './shellData.js';

/** The page's shell data, read through the teacher API client. */
export const teacherShellData = createShellDataSource(teacherApi);

/**
 * The shell's data source (shellData.js). The page uses teacherShellData;
 * tests provide one built on a fake API client.
 */
export const ShellDataContext = createContext(teacherShellData);
