import { EmployeeService } from './employee.service';

describe('EmployeeService — department & designation FK resolution and role mapping', () => {
  let service: EmployeeService;
  let fakePrisma: any;
  let fakeEmailService: any;

  const departments = [
    { id: 'dept-uuid-eng', code: 'ENG', name: 'Engineering', description: 'Tech' },
    { id: 'dept-uuid-hr', code: 'HR', name: 'Human Resources', description: 'People' },
  ];

  let designations: Array<{ id: string; code: string; title: string; departmentId: string | null }>;
  let employees: Array<any>;

  beforeEach(() => {
    designations = [];
    employees = [
      {
        id: 'mgr-uuid-1',
        employeeCode: 'EMP-MGR1',
        firstName: 'Raj',
        lastName: 'Manager',
        email: 'raj.manager@company.com',
        departmentId: 'dept-uuid-eng',
        employmentStatus: 'ACTIVE',
      },
    ];

    const findDept = ({ where }: any) => {
      const clauses = where?.OR || [where];
      return (
        departments.find((d) =>
          clauses.some((c: any) => (c.id && d.id === c.id) || (c.code && d.code === c.code) || (c.name && d.name === c.name)),
        ) || null
      );
    };

    const findDesig = ({ where }: any) => {
      const clauses = where?.OR || [where];
      return (
        designations.find((des) =>
          clauses.some(
            (c: any) =>
              (c.id && des.id === c.id) ||
              (c.code && des.code === c.code) ||
              (c.title && des.title === c.title),
          ),
        ) || null
      );
    };

    fakePrisma = {
      department: {
        findFirst: jest.fn().mockImplementation(findDept),
      },
      designation: {
        findFirst: jest.fn().mockImplementation(findDesig),
        create: jest.fn().mockImplementation(({ data }) => {
          if (data.departmentId && !departments.some((d) => d.id === data.departmentId)) {
            throw new Error(`Foreign key constraint violated: department_id (${data.departmentId})`);
          }
          const created = { id: `desig-uuid-${designations.length + 1}`, ...data };
          designations.push(created);
          return Promise.resolve(created);
        }),
      },
      employeeOfficeAssignment: {
        create: jest.fn().mockResolvedValue({ id: 'assign-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      employee: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          return Promise.resolve(
            employees.find((e) => (where.id && e.id === where.id) || (where.employeeCode && e.employeeCode === where.employeeCode) || (where.email && e.email === where.email)) || null,
          );
        }),
        findFirst: jest.fn().mockImplementation(({ where }) => {
          const clauses = where?.OR || [where];
          return Promise.resolve(
            employees.find((e) =>
              clauses.some(
                (c: any) =>
                  (c.id && e.id === c.id) ||
                  (c.employeeCode && e.employeeCode === c.employeeCode) ||
                  (c.email && e.email === c.email) ||
                  (c.personalEmail && e.personalEmail === c.personalEmail),
              ),
            ) || null,
          );
        }),
        findUniqueOrThrow: jest.fn().mockImplementation(({ where }) => {
          const emp = employees.find((e) => e.id === where.id);
          if (!emp) throw new Error('Not found');
          return Promise.resolve(emp);
        }),
        create: jest.fn().mockImplementation(({ data }) => {
          if (data.departmentId && !departments.some((d) => d.id === data.departmentId)) {
            throw new Error(`Foreign key constraint violated on employee.department_id (${data.departmentId})`);
          }
          const dept = departments.find((d) => d.id === data.departmentId) || null;
          const desig = designations.find((d) => d.id === data.designationId) || null;
          const mgr = employees.find((e) => e.id === data.managerId) || null;
          const rec = {
            id: `emp-uuid-${employees.length + 1}`,
            ...data,
            department: dept,
            designation: desig,
            manager: mgr,
            assignments: [],
            employmentStatus: data.employmentStatus || 'ACTIVE',
            dateOfJoining: data.dateOfJoining || new Date('2026-12-08'),
          };
          employees.push(rec);
          return Promise.resolve(rec);
        }),
        update: jest.fn().mockImplementation(({ where, data }) => {
          const target = employees.find((e) => e.id === where.id || e.employeeCode === where.employeeCode);
          if (!target) throw new Error('Not found');
          Object.entries(data).forEach(([k, v]) => {
            if (v !== undefined) target[k] = v;
          });
          if (data.departmentId !== undefined) {
            target.department = departments.find((d) => d.id === data.departmentId) || null;
          }
          if (data.designationId !== undefined) {
            target.designation = designations.find((d) => d.id === data.designationId) || null;
          }
          return Promise.resolve(target);
        }),
      },
      $transaction: jest.fn().mockImplementation((cb) => cb(fakePrisma)),
      $queryRawUnsafe: jest.fn().mockImplementation((sql: string, ...args: any[]) => {
        if (sql.includes('FROM auth_service.roles WHERE name')) {
          return Promise.resolve([{ id: `auth-role-${args[0]}` }]);
        }
        if (sql.includes('FROM auth_service.users') && sql.includes('auth_service.roles')) {
          if (args[0] === 'raj.manager@company.com' || args[1] === 'emp-mgr1') {
            return Promise.resolve([{ id: 'auth-role-MANAGER', name: 'MANAGER' }]);
          }
          return Promise.resolve([]);
        }
        return Promise.resolve([]);
      }),
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    };

    fakeEmailService = {
      sendCredentialEmail: jest.fn().mockResolvedValue({
        delivered: false,
        mode: 'skipped',
        message: 'skipped',
      }),
    };

    service = new EmployeeService(fakePrisma, fakeEmailService);
  });

  it('creates a MANAGER with department code "ENG" by resolving department UUID before designation.create', async () => {
    const created = await service.createEmployee({
      employeeCode: 'EMP-9001',
      firstName: 'Neha',
      lastName: 'Lead',
      email: 'neha.lead@company.com',
      personalEmail: 'neha@gmail.com',
      departmentId: 'ENG',
      jobTitle: 'Department Manager',
      roleId: 'role-manager',
      sendEmail: false,
    });

    expect(fakePrisma.designation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Department Manager',
          departmentId: 'dept-uuid-eng',
        }),
      }),
    );
    expect(created.role.name).toBe('MANAGER');
    expect(created.department?.code).toBe('ENG');
  });

  it('creates an ADMIN with department code "ENG" and maps role ADMIN/SUPER_ADMIN without falling back to HR_ADMIN', async () => {
    const created = await service.createEmployee({
      employeeCode: 'EMP-9002',
      firstName: 'Karan',
      lastName: 'Admin',
      email: 'karan.admin@company.com',
      personalEmail: 'karan@gmail.com',
      departmentId: 'ENG',
      jobTitle: 'System Administrator',
      roleId: 'ADMIN',
      sendEmail: false,
    });

    expect(fakePrisma.designation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'System Administrator',
          departmentId: 'dept-uuid-eng',
        }),
      }),
    );
    expect(created.role.name).toBe('SUPER_ADMIN');
  });

  it('creates an INTERN / EMPLOYEE with department code "ENG" and single assigned manager', async () => {
    const created = await service.createEmployee({
      employeeCode: 'EMP-9003',
      firstName: 'Asha',
      lastName: 'Intern',
      email: 'asha.intern@intern.company.com',
      personalEmail: 'asha@gmail.com',
      departmentId: 'ENG',
      jobTitle: 'Intern Trainee',
      roleId: 'role-employee',
      managerId: 'EMP-MGR1',
      sendEmail: false,
    });

    expect(fakePrisma.designation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Intern Trainee',
          departmentId: 'dept-uuid-eng',
        }),
      }),
    );
    expect(created.role.name).toBe('EMPLOYEE');
    expect(created.managerId).toBe('EMP-MGR1');
  });

  it('updates employee with department code "HR" and new jobTitle without FK constraint error', async () => {
    const updated = await service.updateEmployee('EMP-MGR1', {
      departmentId: 'HR',
      jobTitle: 'People Operations Lead',
    });

    expect(fakePrisma.designation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'People Operations Lead',
          departmentId: 'dept-uuid-hr',
        }),
      }),
    );
    expect(updated.department?.code).toBe('HR');
  });
});
