import { OrganizationService } from './organization.service';
import { AppException } from '../../common/exceptions/app.exception';

describe('OrganizationService', () => {
  let service: OrganizationService;
  let fakePrisma: any;

  beforeEach(() => {
    fakePrisma = {
      department: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'dept-1',
            code: 'ENG',
            name: 'Engineering',
            description: 'Tech dept',
            designations: [{ id: 'des-1', code: 'SWE', title: 'Software Engineer' }],
            _count: { employees: 5 },
            createdAt: new Date('2026-01-01'),
            updatedAt: new Date('2026-01-02'),
          },
        ]),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'dept-new', ...data })),
        update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'dept-1', ...data })),
        delete: jest.fn().mockResolvedValue({ id: 'dept-1' }),
      },
      designation: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'des-new', ...data })),
      },
    };

    service = new OrganizationService(fakePrisma);
  });

  describe('listDepartments', () => {
    it('returns formatted departments with employeeCount', async () => {
      const res = await service.listDepartments();
      expect(res).toHaveLength(1);
      expect(res[0].code).toBe('ENG');
      expect(res[0].employeeCount).toBe(5);
      expect(res[0].status).toBe('ACTIVE');
    });
  });

  describe('createDepartment', () => {
    it('throws AppException if department code already exists', async () => {
      fakePrisma.department.findFirst.mockResolvedValue({ id: 'dept-1', code: 'ENG' });
      await expect(
        service.createDepartment({ code: 'ENG', name: 'Engineering', description: 'desc' }),
      ).rejects.toThrow(AppException);
    });

    it('creates and returns department if code is unique', async () => {
      fakePrisma.department.findFirst.mockResolvedValue(null);
      const res = await service.createDepartment({ code: 'mkt', name: 'Marketing', description: 'desc' });
      expect(res.code).toBe('MKT');
      expect(fakePrisma.department.create).toHaveBeenCalledWith({
        data: { code: 'MKT', name: 'Marketing', description: 'desc' },
      });
    });
  });

  describe('updateDepartment & deleteDepartment', () => {
    it('blocks deleting a department with assigned employees', async () => {
      fakePrisma.department.findFirst.mockResolvedValue({
        id: 'dept-1',
        code: 'ENG',
        name: 'Engineering',
        _count: { employees: 3, designations: 1 },
      });
      await expect(service.deleteDepartment('ENG')).rejects.toThrow(/Cannot remove department/i);
    });

    it('deletes an empty department cleanly', async () => {
      fakePrisma.department.findFirst.mockResolvedValue({
        id: 'dept-2',
        code: 'TEMP',
        name: 'Temporary',
        _count: { employees: 0, designations: 1 },
      });
      const res = await service.deleteDepartment('TEMP');
      expect(res.success).toBe(true);
      expect(fakePrisma.designation.deleteMany).toHaveBeenCalledWith({ where: { departmentId: 'dept-2' } });
      expect(fakePrisma.department.delete).toHaveBeenCalledWith({ where: { id: 'dept-2' } });
    });

    it('updates department name and description', async () => {
      fakePrisma.department.findFirst.mockResolvedValue({
        id: 'dept-1',
        code: 'ENG',
        name: 'Engineering',
        _count: { employees: 2 },
      });
      fakePrisma.department.findUnique.mockResolvedValue(null);
      const updated = await service.updateDepartment('ENG', { name: 'Product Engineering', description: 'Updated' });
      expect(updated.name).toBe('Product Engineering');
    });
  });

  describe('listRoles', () => {
    it('returns predefined system roles including MANAGER', async () => {
      const roles = await service.listRoles();
      expect(roles).toHaveLength(4);
      expect(roles.map((r) => r.name)).toContain('SUPER_ADMIN');
      expect(roles.map((r) => r.name)).toContain('MANAGER');
      expect(roles.map((r) => r.name)).toContain('EMPLOYEE');
    });
  });
});
